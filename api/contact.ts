/**
 * Delivers website form submissions to the business inbox through Resend.
 * The recipient is fixed on the server, so this endpoint can't be used to email anyone else.
 *
 * Environment variables (set in Vercel):
 *   RESEND_API_KEY  required
 *   CONTACT_EMAIL   optional, comma-separated inboxes; defaults to esiethomes@gmail.com
 *   EMAIL_FROM      optional, defaults to hello@findaspace.help (must be on a domain verified in Resend)
 */

const DEFAULT_RECIPIENTS = ["esiethomes@gmail.com"];
// Where visitors' replies to their auto-reply go.
const BUSINESS_EMAIL = "esiethomes@gmail.com";
const recipients = () => {
  const list = (process.env.CONTACT_EMAIL ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  return list.length ? list : DEFAULT_RECIPIENTS;
};
const DEFAULT_SENDER = "Find a Space <hello@findaspace.help>";
const FORM_TYPES = ["jv_application", "property_listing", "property_report", "property_verification"];
const ATTACHMENT_EXTENSIONS = ["pdf", "jpg", "jpeg", "png"];
const MAX_FIELDS = 30;
const MAX_LABEL_LENGTH = 80;
const MAX_VALUE_LENGTH = 5000;
const MAX_SUBJECT_LENGTH = 150;
const MAX_ATTACHMENTS = 2;
const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024; // all files together; keeps the request under Vercel's 4.5MB limit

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
  const { filename, content } = (attachment ?? {}) as { filename?: unknown; content?: unknown };
  if (typeof filename !== "string" || typeof content !== "string") return null;

  const safeName = filename.replace(/[^\w.\- ]/g, "_").slice(-120);
  const extension = safeName.split(".").pop()?.toLowerCase() ?? "";
  const validBase64 = content.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(content);

  if (!ATTACHMENT_EXTENSIONS.includes(extension) || !validBase64) return null;
  return { filename: safeName, content };
};

/** Accepts `attachments` (up to MAX_ATTACHMENTS files) or the older single `attachment`. */
const cleanAttachments = (body: Record<string, unknown>) => {
  const raw = Array.isArray(body.attachments)
    ? body.attachments
    : body.attachment === undefined || body.attachment === null
      ? []
      : [body.attachment];
  if (raw.length > MAX_ATTACHMENTS) return null;

  const cleaned = raw.map(cleanAttachment);
  if (cleaned.some((file) => file === null)) return null;

  const files = cleaned as { filename: string; content: string }[];
  const bytes = files.reduce((total, file) => total + Math.floor((file.content.length * 3) / 4), 0);
  return bytes > MAX_ATTACHMENT_BYTES ? null : files;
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
  const attachments = cleanAttachments(body);

  if (
    !FORM_TYPES.includes(body.formType as string) ||
    !subject ||
    subject.length > MAX_SUBJECT_LENGTH ||
    !fields ||
    !attachments ||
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
      to: recipients(),
      ...(body.replyTo ? { reply_to: body.replyTo } : {}),
      subject,
      html: buildHtml(subject, fields),
      text: fields.map(({ label, value }) => `${label}: ${value}`).join("\n"),
      ...(attachments.length ? { attachments } : {}),
    }),
  });

  if (!resendResponse.ok) {
    console.error("Resend rejected the email:", resendResponse.status, await resendResponse.text());
    return respond({ error: "The email could not be sent." }, 502);
  }

  if (body.replyTo) {
    await sendAutoReply(apiKey, body.formType as FormType, body.replyTo as string);
  }

  return respond({ success: true });
}

type FormType = "jv_application" | "property_listing" | "property_report" | "property_verification";

// Fixed wording only: the visitor's own text is never echoed back, so this
// endpoint can't be used to send arbitrary content to arbitrary addresses.
const AUTO_REPLIES: Record<FormType, { subject: string; body: string }> = {
  jv_application: {
    subject: "We've received your joint venture application",
    body: "Thank you for your interest in partnering with us. Our team is reviewing your application and will get back to you within 5 to 7 working days.",
  },
  property_listing: {
    subject: "We've received your property listing",
    body: "Thank you for listing your property with us. Our team will review the details and contact you if we need anything else before it goes live.",
  },
  property_verification: {
    subject: "We've received your property search application",
    body: "Thank you for applying for a property search. Our team will review your documents and contact you with the next steps.",
  },
  property_report: {
    subject: "We've received your report",
    body: "Thank you for letting us know. Our team will look into the listing you reported and take action where needed.",
  },
};

/** Sends the submitter a confirmation. Failures are logged, never shown to the visitor. */
const sendAutoReply = async (apiKey: string, formType: FormType, to: string) => {
  const { subject, body } = AUTO_REPLIES[formType];
  const closing = "If you have any questions, simply reply to this email.";

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || DEFAULT_SENDER,
        to: [to],
        reply_to: BUSINESS_EMAIL,
        subject,
        html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#0c2a1e;">
          <h2 style="font-size:20px;">${subject}</h2>
          <p style="font-size:15px;line-height:1.6;">Hello,</p>
          <p style="font-size:15px;line-height:1.6;">${body}</p>
          <p style="font-size:15px;line-height:1.6;">${closing}</p>
          <p style="font-size:15px;line-height:1.6;">Find a Space</p>
        </div>`,
        text: `Hello,\n\n${body}\n\n${closing}\n\nFind a Space`,
      }),
    });

    if (!response.ok) {
      console.error("Auto-reply was not sent:", response.status, await response.text());
    }
  } catch (error) {
    console.error("Auto-reply was not sent:", error);
  }
};
