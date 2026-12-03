/** Address behind every "Email" enquiry button on the site. */
export const ENQUIRY_EMAIL = "esiethomes@gmail.com";

export const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;

export interface FormEmail {
  formType:
    | "jv_application"
    | "property_listing"
    | "property_report"
    | "property_verification"
    | "general_inquiry";
  subject: string;
  replyTo?: string;
  /** Hidden anti-spam field: real visitors leave it empty. */
  website?: string;
  fields: { label: string; value: string | number | null | undefined }[];
  /** Up to two files, at most MAX_ATTACHMENT_BYTES together. */
  attachments?: (File | null | undefined)[];
  attachment?: File | null;
}

const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("We couldn't read that file. Choose it again."));
    reader.readAsDataURL(file);
  });

/** Sends a form submission to the business inbox. Throws if it was not delivered. */
export const sendFormEmail = async ({ attachment, attachments, fields, replyTo, ...email }: FormEmail) => {
  const files = [...(attachments ?? []), attachment].filter((file): file is File => Boolean(file));

  const response = await fetch("/api/contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...email,
      replyTo: replyTo?.trim() || undefined,
      fields: fields.map(({ label, value }) => ({ label, value: String(value ?? "") })),
      attachments: await Promise.all(
        files.map(async (file) => ({ filename: file.name, content: await toBase64(file) }))
      ),
    }),
  });

  const isJson = response.headers.get("content-type")?.includes("application/json");
  const result = isJson ? await response.json().catch(() => null) : null;

  if (!response.ok || !result?.success) {
    throw new Error(result?.error || "We couldn't send this right now. Try again in a moment.");
  }
};
