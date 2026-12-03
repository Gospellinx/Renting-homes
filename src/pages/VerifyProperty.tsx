import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { Shield, Search, FileCheck, Upload, CheckCircle, IdCard } from "lucide-react";
import BackButton from "@/components/BackButton";
import { toast } from "@/hooks/use-toast";
import { MAX_ATTACHMENT_BYTES, sendFormEmail } from "@/lib/formEmail";

const DOCUMENT_TITLES: Record<string, string> = {
  coo: "Certificate of Occupancy (C of O)",
  roo: "Right of Occupancy (R of O)",
};
const PROPERTY_TYPES: Record<string, string> = {
  residential: "Residential",
  commercial: "Commercial",
};
const FILE_TYPES = ".pdf,.jpg,.jpeg,.png";

const VerifyProperty = () => {
  const [reference, setReference] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [formData, setFormData] = useState({
    fullName: "",
    email: "",
    phone: "",
    documentTitle: "",
    propertyType: "",
    description: "",
  });
  const [authorityLetter, setAuthorityLetter] = useState<File | null>(null);
  const [ninCard, setNinCard] = useState<File | null>(null);

  const showError = (title: string, description: string) =>
    toast({ title, description, variant: "destructive" });

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (!formData.documentTitle || !formData.propertyType) {
      showError("Some details are missing", "Choose the document title and property type.");
      return;
    }
    if (!authorityLetter || !ninCard) {
      showError("Documents are missing", "Upload the letter of authority and your NIN card.");
      return;
    }
    if (authorityLetter.size + ninCard.size > MAX_ATTACHMENT_BYTES) {
      showError("Files are too large", "The two files together must be 3MB or less.");
      return;
    }

    const newReference = `VER-${Date.now().toString().slice(-8)}`;
    setIsSending(true);
    try {
      await sendFormEmail({
        formType: "property_verification",
        subject: `Property search application ${newReference}: ${formData.fullName.trim()}`.slice(0, 150),
        replyTo: formData.email,
        attachments: [authorityLetter, ninCard],
        fields: [
          { label: "Reference", value: newReference },
          { label: "Full name", value: formData.fullName },
          { label: "Email", value: formData.email },
          { label: "Phone", value: formData.phone },
          { label: "Title of document", value: DOCUMENT_TITLES[formData.documentTitle] },
          { label: "Property type", value: PROPERTY_TYPES[formData.propertyType] },
          { label: "Description", value: formData.description },
          { label: "Attached", value: `Letter of authority (${authorityLetter.name}), NIN card (${ninCard.name})` },
        ],
      });

      setReference(newReference);
      setTimeout(() => {
        document.getElementById("results-section")?.scrollIntoView({ behavior: "smooth" });
      }, 100);
    } catch (error) {
      showError("Application not sent", error instanceof Error ? error.message : "Try again in a moment.");
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="relative min-h-screen overflow-hidden bg-[linear-gradient(180deg,#f2f4fb_0%,#f7f7fb_42%,#f4f1ec_100%)]">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_top_left,rgba(30,142,78,0.06),transparent_34%),radial-gradient(circle_at_top_right,rgba(30,142,78,0.06),transparent_28%),radial-gradient(circle_at_bottom,rgba(30,142,78,0.06),transparent_42%)] z-0" />
      
      {/* Header with Back Button */}
      <header className="relative z-40 border-b border-[#dce3da] bg-white/80 backdrop-blur supports-[backdrop-filter]:bg-white/60 sticky top-0">
        <div className="container flex h-16 items-center">
          <BackButton />
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative z-10 bg-[linear-gradient(135deg,rgba(238,241,255,0.6)_0%,rgba(233,236,255,0.6)_100%)] py-20">
        <div className="container mx-auto px-4 text-center">
          <div className="flex justify-center mb-6">
            <Shield className="h-16 w-16 text-[#0f3d2a]" />
          </div>
          <h1 className="text-4xl md:text-6xl font-bold text-[#0c2a1e] mb-6">
            Don't Get Scammed
          </h1>
          <p className="text-xl md:text-2xl text-[#5b6b62] mb-4">
            Find out all you need to know about that property
          </p>
          <div className="flex items-center justify-center gap-2 text-lg text-[#5b6b62]">
            <Search className="h-5 w-5" />
            <span>You can search right from your home, office or during the meeting</span>
          </div>
        </div>
      </section>

      {/* Statement Section */}
      <section className="relative z-10 py-16 bg-white/50">
        <div className="container mx-auto px-4">
          <div className="grid md:grid-cols-3 gap-8 text-center">
            <div className="flex flex-col items-center">
              <FileCheck className="h-12 w-12 text-[#0f3d2a] mb-4" />
              <h3 className="text-xl font-semibold mb-2 text-[#0c2a1e]">Verify Documents</h3>
              <p className="text-[#5b6b62]">
                Authenticate property documents and ownership certificates
              </p>
            </div>
            <div className="flex flex-col items-center">
              <Search className="h-12 w-12 text-primary mb-4" />
              <h3 className="text-xl font-semibold mb-2">Search Anywhere</h3>
              <p className="text-muted-foreground">
                Conduct property searches from the comfort of your location
              </p>
            </div>
            <div className="flex flex-col items-center">
              <Shield className="h-12 w-12 text-primary mb-4" />
              <h3 className="text-xl font-semibold mb-2">Stay Protected</h3>
              <p className="text-muted-foreground">
                Avoid property fraud with comprehensive verification
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Application Form Section */}
      <section className="py-20">
        <div className="container mx-auto px-4 max-w-2xl">
          <Card>
            <CardHeader>
              <CardTitle className="text-2xl text-center">Application for Search</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-6">
                <div className="space-y-2">
                  <Label htmlFor="full-name">Full Name</Label>
                  <Input
                    id="full-name"
                    required
                    maxLength={100}
                    autoComplete="name"
                    value={formData.fullName}
                    onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                  />
                </div>

                <div className="grid gap-6 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="email">Email</Label>
                    <Input
                      id="email"
                      type="email"
                      required
                      autoComplete="email"
                      value={formData.email}
                      onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="phone">Phone Number</Label>
                    <Input
                      id="phone"
                      type="tel"
                      required
                      maxLength={20}
                      autoComplete="tel"
                      value={formData.phone}
                      onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="document-title">Title of Document</Label>
                  <Select onValueChange={(value) => setFormData({...formData, documentTitle: value})}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select document type" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="coo">Certificate of Occupancy (C of O)</SelectItem>
                      <SelectItem value="roo">Right of Occupancy (R of O)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="property-type">Property Type</Label>
                  <Select onValueChange={(value) => setFormData({...formData, propertyType: value})}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select property type" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="residential">Residential</SelectItem>
                      <SelectItem value="commercial">Commercial</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-4">
                  <Label>Document Upload</Label>
                  
                  <div className="space-y-2">
                    <Label htmlFor="description" className="text-sm">Description</Label>
                    <Textarea 
                      id="description"
                      placeholder="Provide a brief description of the property and documents"
                      rows={3}
                      value={formData.description}
                      onChange={(e) => setFormData({...formData, description: e.target.value})}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="authority-letter" className="text-sm">Letter of Authority from Property Owner</Label>
                    <div className="border-2 border-dashed border-border rounded-lg p-6 text-center hover:border-primary/50 transition-colors">
                      <Upload className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
                      <p className="text-sm text-muted-foreground mb-2">
                        Upload letter of authority approving search
                      </p>
                      <Input 
                        type="file" 
                        id="authority-letter"
                        className="hidden"
                        accept={FILE_TYPES}
                        onChange={(e) => setAuthorityLetter(e.target.files?.[0] ?? null)}
                      />
                      <Label 
                        htmlFor="authority-letter" 
                        className="cursor-pointer text-primary hover:text-primary/80 text-sm font-medium"
                      >
                        {authorityLetter ? "Change File" : "Choose File"}
                      </Label>
                      <p className="mt-2 text-xs text-muted-foreground break-all">
                        {authorityLetter ? authorityLetter.name : "PDF, JPG or PNG"}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="nin-card" className="text-sm">ID Card Upload (NIN)</Label>
                    <div className="border-2 border-dashed border-border rounded-lg p-6 text-center hover:border-primary/50 transition-colors">
                      <IdCard className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
                      <p className="text-sm text-muted-foreground mb-2">
                        Upload your National Identification Number (NIN) card
                      </p>
                      <Input 
                        type="file" 
                        id="nin-card"
                        className="hidden"
                        accept={FILE_TYPES}
                        onChange={(e) => setNinCard(e.target.files?.[0] ?? null)}
                      />
                      <Label 
                        htmlFor="nin-card" 
                        className="cursor-pointer text-primary hover:text-primary/80 text-sm font-medium"
                      >
                        {ninCard ? "Change File" : "Choose File"}
                      </Label>
                      <p className="mt-2 text-xs text-muted-foreground break-all">
                        {ninCard ? ninCard.name : "PDF, JPG or PNG"}
                      </p>
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">Both files together can be up to 3MB.</p>
                </div>

                <Button type="submit" className="w-full" size="lg" disabled={isSending}>
                  {isSending ? "Sending..." : "Submit Application"}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* Confirmation Section */}
      {reference && (
        <section id="results-section" className="py-20 bg-muted/30">
          <div className="container mx-auto px-4 max-w-4xl">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-center mb-4">
                  <CheckCircle className="h-16 w-16 text-[#0f3d2a]" />
                </div>
                <CardTitle className="text-2xl text-center">Application Received</CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="bg-muted/50 rounded-lg p-6 text-center space-y-4">
                  <p className="text-lg text-foreground leading-relaxed">
                    Thank you. Our team will review your documents and contact you with the next steps.
                    A confirmation has been sent to <strong className="break-all">{formData.email}</strong>.
                  </p>
                  <Separator />
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <span className="text-muted-foreground">Reference Number:</span>
                      <p className="font-mono">{reference}</p>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Date Submitted:</span>
                      <p>{new Date().toLocaleDateString()}</p>
                    </div>
                  </div>
                  <Separator />
                  <p className="text-sm text-muted-foreground">
                    You can also check a property's status directly with <strong>AGIS</strong> (Abuja Geographic Information Systems).
                  </p>
                  <p className="text-primary font-semibold text-xl italic">
                    "Make smart and safe deals."
                  </p>
                </div>

                <div className="flex justify-center">
                  <Button variant="outline" asChild>
                    <a href="https://agis.fct.gov.ng" target="_blank" rel="noopener noreferrer">
                      Visit AGIS Website
                    </a>
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </section>
      )}
    </div>
  );
};

export default VerifyProperty;