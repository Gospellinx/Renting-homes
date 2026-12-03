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
const FORM_TYPES = ["jv_application", "property_listing", "property_report", "property_verification", "general_inquiry"];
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
      ...buildNotification(
        body.formType as FormType,
        subject,
        fields,
        attachments,
        body.replyTo as string | undefined
      ),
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

type FormType =
  | "jv_application"
  | "property_listing"
  | "property_report"
  | "property_verification"
  | "general_inquiry";

// ---------------------------------------------------------------------------
// Email design. Table layout with inline styles so it renders the same in
// Gmail, Outlook and Apple Mail.
// ---------------------------------------------------------------------------

const SITE_URL = "https://www.findaspace.help";
const LOGO_URL = `${SITE_URL}/assets/homes-logo.png`;
const FONT = "'Segoe UI',Helvetica,Arial,sans-serif";
const COLORS = {
  page: "#f2f5f0",
  card: "#ffffff",
  ink: "#0c2a1e",
  muted: "#5b6b62",
  line: "#e3e9e1",
  accent: "#1e8e4e",
  tint: "#eef5ef",
};

const FORM_LABELS: Record<FormType, string> = {
  jv_application: "Joint venture application",
  property_listing: "Property listing",
  property_report: "Property report",
  property_verification: "Property search application",
  general_inquiry: "Inquiry",
};

const formatDate = (date: Date) =>
  new Intl.DateTimeFormat("en-GB", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Africa/Lagos",
  }).format(date) + " (WAT)";

const button = (href: string, label: string) => `
  <table role="presentation" cellpadding="0" cellspacing="0" border="0">
    <tr>
      <td bgcolor="${COLORS.accent}" style="border-radius:8px;">
        <a href="${href}" target="_blank" style="display:inline-block;padding:13px 26px;font-family:${FONT};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">${label}</a>
      </td>
    </tr>
  </table>`;

const eyebrow = (text: string) => `
  <p style="margin:0 0 12px;font-family:${FONT};font-size:12px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:${COLORS.accent};">${text}</p>`;

/** Wraps content in the branded shell: logo header, white card, footer. */
const layout = ({ preheader, content, footer }: { preheader: string; content: string; footer: string }) => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>Find a Space</title>
</head>
<body style="margin:0;padding:0;background:${COLORS.page};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${preheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLORS.page}" style="background:${COLORS.page};">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
          <tr>
            <td style="padding:0 4px 20px;">
              <a href="${SITE_URL}" target="_blank" style="text-decoration:none;">
                <img src="${LOGO_URL}" width="40" height="40" alt="" style="display:inline-block;vertical-align:middle;border:0;">
                <span style="display:inline-block;vertical-align:middle;margin-left:10px;font-family:${FONT};font-size:20px;font-weight:700;color:${COLORS.ink};">Find a Space</span>
              </a>
            </td>
          </tr>
          <tr>
            <td bgcolor="${COLORS.card}" style="background:${COLORS.card};border-radius:14px;border-top:4px solid ${COLORS.accent};padding:36px 36px 32px;">
              ${content}
            </td>
          </tr>
          <tr>
            <td style="padding:24px 8px 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${COLORS.muted};text-align:center;">
              ${footer}<br>
              &copy; ${new Date().getFullYear()} Find a Space &middot; <a href="${SITE_URL}" target="_blank" style="color:${COLORS.muted};">findaspace.help</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

/** Email to the business inbox with everything the visitor submitted. */
const buildNotification = (
  formType: FormType,
  title: string,
  fields: ContactField[],
  attachments: { filename: string }[],
  replyTo?: string
) => {
  const received = formatDate(new Date());

  const rows = fields
    .map(
      ({ label, value }, index) => `<tr>
        <td valign="top" style="padding:12px 14px;${index ? `border-top:1px solid ${COLORS.line};` : ""}width:36%;font-family:${FONT};font-size:13px;color:${COLORS.muted};">${escapeHtml(label)}</td>
        <td valign="top" style="padding:12px 14px;${index ? `border-top:1px solid ${COLORS.line};` : ""}font-family:${FONT};font-size:14px;line-height:1.55;color:${COLORS.ink};white-space:pre-wrap;word-break:break-word;">${escapeHtml(value)}</td>
      </tr>`
    )
    .join("");

  const files = attachments.length
    ? `<p style="margin:20px 0 0;font-family:${FONT};font-size:14px;color:${COLORS.ink};">
        <strong>Attached (${attachments.length}):</strong> ${attachments.map((file) => escapeHtml(file.filename)).join(", ")}
      </p>`
    : "";

  const reply = replyTo
    ? `<div style="margin-top:28px;">${button(`mailto:${encodeURIComponent(replyTo)}`, `Reply to ${escapeHtml(replyTo)}`)}</div>
       <p style="margin:12px 0 0;font-family:${FONT};font-size:13px;color:${COLORS.muted};">Or just hit Reply: your reply goes straight to the sender.</p>`
    : "";

  const html = layout({
    preheader: `${FORM_LABELS[formType]} received ${received}`,
    footer: "This message was sent from a form on findaspace.help.",
    content: `
      ${eyebrow(`New ${FORM_LABELS[formType].toLowerCase()}`)}
      <h1 style="margin:0 0 6px;font-family:${FONT};font-size:22px;line-height:1.3;color:${COLORS.ink};">${escapeHtml(title)}</h1>
      <p style="margin:0 0 24px;font-family:${FONT};font-size:13px;color:${COLORS.muted};">Received ${received}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${COLORS.line};border-radius:10px;border-collapse:separate;">
        ${rows}
      </table>
      ${files}
      ${reply}`,
  });

  const text = [
    `New ${FORM_LABELS[formType].toLowerCase()}`,
    title,
    `Received ${received}`,
    "",
    ...fields.map(({ label, value }) => `${label}: ${value}`),
    ...(attachments.length ? ["", `Attached: ${attachments.map((file) => file.filename).join(", ")}`] : []),
  ].join("\n");

  return { html, text };
};

// Fixed wording only: the visitor's own text is never echoed back, so this
// endpoint can't be used to send arbitrary content to arbitrary addresses.
const AUTO_REPLIES: Record<FormType, { subject: string; heading: string; intro: string; steps: string[] }> = {
  jv_application: {
    subject: "We've received your joint venture application",
    heading: "Thank you for your application",
    intro: "We've received your joint venture application and our team is now reviewing it.",
    steps: [
      "Our team reviews your application and company details.",
      "If we need more information, we'll reach out to you directly.",
      "You'll hear back from us within 5 to 7 working days.",
    ],
  },
  property_listing: {
    subject: "We've received your property listing",
    heading: "Thank you for listing with us",
    intro: "We've received your property listing and our team is now reviewing the details.",
    steps: [
      "We check the details and photos you submitted.",
      "If we need anything else before it goes live, we'll contact you.",
      "Once everything is in order, your property will be visible to people searching on Find a Space.",
    ],
  },
  property_verification: {
    subject: "We've received your property search application",
    heading: "Your search application is in",
    intro: "We've received your property search application and the documents you uploaded.",
    steps: [
      "Our team reviews your documents and letter of authority.",
      "If anything is missing or unclear, we'll contact you.",
      "We'll get back to you with the next steps for your search.",
    ],
  },
  general_inquiry: {
    subject: "We've received your message",
    heading: "Thanks for getting in touch",
    intro: "We've received your message and a member of our team will read it shortly.",
    steps: [
      "Our team reads your message.",
      "We reply by email, usually within 1 to 2 working days.",
      "If a call would help, we'll use the phone number you gave us.",
    ],
  },
  property_report: {
    subject: "We've received your report",
    heading: "Thank you for your report",
    intro: "Thanks for helping keep Find a Space safe. We've received your report about a listing.",
    steps: [
      "Our team reviews the listing you reported.",
      "If something is wrong, we take action, which can include removing the listing.",
      "We'll contact you if we need more details.",
    ],
  },
};

/** Confirmation email to the person who submitted the form. */
const buildAutoReply = (formType: FormType) => {
  const { subject, heading, intro, steps } = AUTO_REPLIES[formType];

  const stepRows = steps
    .map(
      (step, index) => `<tr>
        <td valign="top" width="36" style="padding:0 0 14px;">
          <div style="width:26px;height:26px;line-height:26px;border-radius:13px;background:${COLORS.tint};text-align:center;font-family:${FONT};font-size:13px;font-weight:700;color:${COLORS.accent};">${index + 1}</div>
        </td>
        <td valign="top" style="padding:3px 0 14px;font-family:${FONT};font-size:15px;line-height:1.55;color:${COLORS.ink};">${step}</td>
      </tr>`
    )
    .join("");

  const html = layout({
    preheader: `${intro} Here's what happens next.`,
    footer: "You're receiving this because you submitted a form on findaspace.help.",
    content: `
      ${eyebrow(`${FORM_LABELS[formType]} received`)}
      <h1 style="margin:0 0 16px;font-family:${FONT};font-size:24px;line-height:1.3;color:${COLORS.ink};">${heading}</h1>
      <p style="margin:0 0 8px;font-family:${FONT};font-size:15px;line-height:1.65;color:${COLORS.ink};">Hello,</p>
      <p style="margin:0 0 28px;font-family:${FONT};font-size:15px;line-height:1.65;color:${COLORS.ink};">${intro}</p>
      <p style="margin:0 0 14px;font-family:${FONT};font-size:13px;font-weight:700;letter-spacing:0.6px;text-transform:uppercase;color:${COLORS.muted};">What happens next</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${stepRows}</table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0 28px;">
        <tr>
          <td bgcolor="${COLORS.tint}" style="background:${COLORS.tint};border-radius:10px;padding:16px 18px;font-family:${FONT};font-size:14px;line-height:1.6;color:${COLORS.ink};">
            <strong>Have a question?</strong> Just reply to this email and it will go straight to our team.
          </td>
        </tr>
      </table>
      ${button(SITE_URL, "Visit Find a Space")}
      <p style="margin:28px 0 0;font-family:${FONT};font-size:15px;line-height:1.65;color:${COLORS.ink};">Warm regards,<br><strong>The Find a Space team</strong></p>`,
  });

  const text = [
    "Hello,",
    "",
    intro,
    "",
    "What happens next:",
    ...steps.map((step, index) => `${index + 1}. ${step}`),
    "",
    "Have a question? Just reply to this email and it will go straight to our team.",
    "",
    "Warm regards,",
    "The Find a Space team",
    SITE_URL,
  ].join("\n");

  return { subject, html, text };
};

/** Sends the submitter a confirmation. Failures are logged, never shown to the visitor. */
const sendAutoReply = async (apiKey: string, formType: FormType, to: string) => {
  const { subject, html, text } = buildAutoReply(formType);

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
        html,
        text,
      }),
    });

    if (!response.ok) {
      console.error("Auto-reply was not sent:", response.status, await response.text());
    }
  } catch (error) {
    console.error("Auto-reply was not sent:", error);
  }
};
