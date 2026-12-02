/**
 * Delivers website form submissions to the business inbox through Resend.
 * The recipient is fixed on the server, so this endpoint can't be used to email anyone else.
 *
 * Environment variables (set in Vercel):
 *   RESEND_API_KEY  required
 *   CONTACT_EMAIL   optional, defaults to esiethomes@gmail.com
 *   EMAIL_FROM      optional, defaults to Resend's test sender
 */

const DEFAULT_RECIPIENT = "esiethomes@gmail.com";
const DEFAULT_SENDER = "Find a Space <onboarding@resend.dev>";
const FORM_TYPES = ["jv_application", "property_listing", "property_report"];
const ATTACHMENT_EXTENSIONS = ["pdf", "jpg", "jpeg", "png"];
const MAX_FIELDS = 30;
const MAX_LABEL_LENGTH = 80;
const MAX_VALUE_LENGTH = 5000;
const MAX_SUBJECT_LENGTH = 150;
const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024; // keeps the request under Vercel's 4.5MB limit

interface ContactField {
  label: string;
  value: string;
}

const respond = (body: Record<string, unknown>, status = 200) =>
  Response.json(body, { status });

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const singleLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim();

const isEmail = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= 254 &&
  /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(value);

const isSameOrigin = (request: Request) => {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  if (!origin || !host) return false;

  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
};

const cleanFields = (fields: unknown): ContactField[] | null => {
  if (!Array.isArray(fields) || fields.length === 0 || fields.length > MAX_FIELDS) return null;

  const cleaned: ContactField[] = [];
  for (const field of fields) {
    if (typeof field?.label !== "string" || typeof field?.value !== "string") return null;
    if (field.label.length > MAX_LABEL_LENGTH || field.value.length > MAX_VALUE_LENGTH) return null;

    const value = field.value.trim();
    if (value) cleaned.push({ label: singleLine(field.label), value });
  }

  return cleaned.length ? cleaned : null;
};

const cleanAttachment = (attachment: unknown) => {
  if (attachment === undefined || attachment === null) return { ok: true as const };

  const { filename, content } = attachment as { filename?: unknown; content?: unknown };
  if (typeof filename !== "string" || typeof content !== "string") return { ok: false as const };

  const safeName = filename.replace(/[^\w.\- ]/g, "_").slice(-120);
  const extension = safeName.split(".").pop()?.toLowerCase() ?? "";
  const validBase64 = content.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(content);
  const bytes = Math.floor((content.length * 3) / 4);

  if (!ATTACHMENT_EXTENSIONS.includes(extension) || !validBase64 || bytes > MAX_ATTACHMENT_BYTES) {
    return { ok: false as const };
  }

  return { ok: true as const, value: { filename: safeName, content } };
};

const buildHtml = (title: string, fields: ContactField[]) => {
  const rows = fields
    .map(
      ({ label, value }) => `<tr>
        <td style="padding:10px 12px;border-bottom:1px solid #dce3da;color:#5b6b62;font-size:13px;vertical-align:top;width:34%;">${escapeHtml(label)}</td>
        <td style="padding:10px 12px;border-bottom:1px solid #dce3da;color:#0c2a1e;font-size:14px;white-space:pre-wrap;">${escapeHtml(value)}</td>
      </tr>`
    )
    .join("");

  return `<div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;">
    <h2 style="color:#0c2a1e;font-size:20px;">${escapeHtml(title)}</h2>
    <table style="width:100%;border-collapse:collapse;background:#ffffff;">${rows}</table>
  </div>`;
};

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return respond({ error: "Request not allowed." }, 403);

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error("RESEND_API_KEY is not set.");
    return respond({ error: "Email delivery is not set up yet." }, 503);
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return respond({ error: "Invalid request." }, 400);
  }

  // Hidden field that only bots fill in. Report success so they don't retry.
  if (body.website) return respond({ success: true });

  const subject = typeof body.subject === "string" ? singleLine(body.subject) : "";
  const fields = cleanFields(body.fields);
  const attachment = cleanAttachment(body.attachment);

  if (
    !FORM_TYPES.includes(body.formType as string) ||
    !subject ||
    subject.length > MAX_SUBJECT_LENGTH ||
    !fields ||
    !attachment.ok ||
    (body.replyTo !== undefined && !isEmail(body.replyTo))
  ) {
    return respond({ error: "Some details are missing or invalid." }, 400);
  }

  const resendResponse = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM || DEFAULT_SENDER,
      to: [process.env.CONTACT_EMAIL || DEFAULT_RECIPIENT],
      ...(body.replyTo ? { reply_to: body.replyTo } : {}),
      subject,
      html: buildHtml(subject, fields),
      text: fields.map(({ label, value }) => `${label}: ${value}`).join("\n"),
      ...(attachment.value ? { attachments: [attachment.value] } : {}),
    }),
  });

  if (!resendResponse.ok) {
    console.error("Resend rejected the email:", resendResponse.status, await resendResponse.text());
    return respond({ error: "The email could not be sent." }, 502);
  }

  return respond({ success: true });
}
