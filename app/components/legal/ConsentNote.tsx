/**
 * The consent line that sits directly under a form, a consultation button or
 * a payment button (developer instructions §3 and §5, 6-Dec-2026). Small
 * text, but never hidden: 12px, muted ink at 4.5:1 or better, underlined
 * links with a 24px tap area, opening in a new tab so a half-filled form is
 * never lost. Styles: app/legal.css (.consent-note).
 */
export type ConsentVariant = "form" | "consultation" | "payment";

const LEAD: Record<ConsentVariant, string> = {
  form: "By submitting this form, you agree to our",
  consultation: "By booking or attending a consultation, you agree to our",
  payment: "By making a payment, you agree to our",
};

export default function ConsentNote({
  variant = "form",
  className = "",
}: {
  variant?: ConsentVariant;
  className?: string;
}) {
  return (
    <p className={`consent-note ${className}`.trim()}>
      {LEAD[variant]}{" "}
      <a href="/terms-of-service" target="_blank" rel="noopener">
        Terms of Service
      </a>{" "}
      and{" "}
      <a href="/refund-policy" target="_blank" rel="noopener">
        No-Refund Policy
      </a>
      .
      {variant === "consultation" && " This is a lifestyle consultation, not a medical consultation."}
      {variant === "payment" && " All fees are final and non-refundable."}
    </p>
  );
}
