/** Address behind every "Email" enquiry button on the site. */
export const ENQUIRY_EMAIL = "esiethomes@gmail.com";

export const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;

export interface FormEmail {
  formType: "jv_application" | "property_listing" | "property_report";
  subject: string;
  replyTo?: string;
  fields: { label: string; value: string | number | null | undefined }[];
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
export const sendFormEmail = async ({ attachment, fields, replyTo, ...email }: FormEmail) => {
  const response = await fetch("/api/contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...email,
      replyTo: replyTo?.trim() || undefined,
      fields: fields.map(({ label, value }) => ({ label, value: String(value ?? "") })),
      attachment: attachment
        ? { filename: attachment.name, content: await toBase64(attachment) }
        : undefined,
    }),
  });

  const isJson = response.headers.get("content-type")?.includes("application/json");
  const result = isJson ? await response.json().catch(() => null) : null;

  if (!response.ok || !result?.success) {
    throw new Error(result?.error || "We couldn't send this right now. Try again in a moment.");
  }
};
