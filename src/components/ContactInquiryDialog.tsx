import { useState, type ReactNode } from "react";
import { CheckCircle, Loader2, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "@/context/AuthContext";
import { sendFormEmail } from "@/lib/formEmail";

const INQUIRY_TOPICS = [
  "Renting a property",
  "Buying a property",
  "Buying land",
  "Shop or office space",
  "Listing my property",
  "Joint ventures",
  "Something else",
];

const emptyForm = { fullName: "", email: "", phone: "", topic: "", message: "", website: "" };

/** Button that opens an inquiry form in a popup. Submissions go to the business inbox. */
const ContactInquiryDialog = ({ trigger }: { trigger?: ReactNode }) => {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [form, setForm] = useState(emptyForm);

  const update = (key: keyof typeof emptyForm) => (value: string) =>
    setForm((current) => ({ ...current, [key]: value }));

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setSent(false);
      setForm((current) => ({
        ...current,
        fullName: current.fullName || user?.user_metadata?.full_name || "",
        email: current.email || user?.email || "",
      }));
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!form.topic) {
      toast({ title: "Choose a topic", description: "Tell us what your inquiry is about.", variant: "destructive" });
      return;
    }

    setIsSending(true);
    try {
      await sendFormEmail({
        formType: "general_inquiry",
        subject: `Inquiry: ${form.topic} from ${form.fullName.trim()}`.slice(0, 150),
        replyTo: form.email,
        website: form.website,
        fields: [
          { label: "Full name", value: form.fullName },
          { label: "Email", value: form.email },
          { label: "Phone", value: form.phone },
          { label: "Topic", value: form.topic },
          { label: "Message", value: form.message },
          { label: "Sent from page", value: window.location.pathname },
        ],
      });
      setSent(true);
      setForm(emptyForm);
    } catch (error) {
      toast({
        title: "Message not sent",
        description: error instanceof Error ? error.message : "Try again in a moment.",
        variant: "destructive",
      });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button
            variant="outline"
            className="h-11 rounded-full border-[#dce3da] bg-white/85 px-4 text-[#0c2a1e] shadow-[0_10px_25px_rgba(12,42,30,0.08)] transition-all duration-300 hover:border-[#bfd1c2] hover:bg-white"
          >
            <Mail className="h-4 w-4" />
            <span className="hidden sm:inline">Contact us</span>
            <span className="sr-only sm:hidden">Contact us</span>
          </Button>
        )}
      </DialogTrigger>

      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        {sent ? (
          <div className="flex flex-col items-center py-6 text-center">
            <CheckCircle className="h-14 w-14 text-[#1e8e4e]" />
            <DialogTitle className="mt-4 text-2xl text-[#0c2a1e]">Message sent</DialogTitle>
            <DialogDescription className="mt-2 max-w-sm text-base text-[#5b6b62]">
              Thank you for reaching out. We've emailed you a confirmation, and our team will get back to you soon.
            </DialogDescription>
            <Button className="mt-6 rounded-full bg-[#0f3d2a] px-6 hover:bg-[#0a2e1f]" onClick={() => setOpen(false)}>
              Done
            </Button>
          </div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="text-2xl text-[#0c2a1e]">Contact us</DialogTitle>
              <DialogDescription className="text-[#5b6b62]">
                Have a question about a property, listing or partnership? Send us a message and we'll reply by email.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="inquiry-name">Full name</Label>
                <Input
                  id="inquiry-name"
                  required
                  maxLength={100}
                  autoComplete="name"
                  value={form.fullName}
                  onChange={(e) => update("fullName")(e.target.value)}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="inquiry-email">Email</Label>
                  <Input
                    id="inquiry-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={form.email}
                    onChange={(e) => update("email")(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="inquiry-phone">
                    Phone <span className="font-normal text-[#5b6b62]">(optional)</span>
                  </Label>
                  <Input
                    id="inquiry-phone"
                    type="tel"
                    maxLength={20}
                    autoComplete="tel"
                    value={form.phone}
                    onChange={(e) => update("phone")(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="inquiry-topic">What is it about?</Label>
                <Select value={form.topic} onValueChange={update("topic")}>
                  <SelectTrigger id="inquiry-topic">
                    <SelectValue placeholder="Choose a topic" />
                  </SelectTrigger>
                  <SelectContent>
                    {INQUIRY_TOPICS.map((topic) => (
                      <SelectItem key={topic} value={topic}>
                        {topic}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="inquiry-message">Message</Label>
                <Textarea
                  id="inquiry-message"
                  required
                  rows={5}
                  maxLength={3000}
                  placeholder="Tell us what you're looking for, including location and budget if relevant."
                  value={form.message}
                  onChange={(e) => update("message")(e.target.value)}
                />
              </div>

              {/* Hidden from people; bots that fill it in are ignored. */}
              <input
                type="text"
                name="website"
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                className="hidden"
                value={form.website}
                onChange={(e) => update("website")(e.target.value)}
              />

              <Button
                type="submit"
                disabled={isSending}
                className="h-11 w-full rounded-full bg-[#0f3d2a] text-white hover:bg-[#0a2e1f]"
              >
                {isSending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Sending...
                  </>
                ) : (
                  "Send message"
                )}
              </Button>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default ContactInquiryDialog;
