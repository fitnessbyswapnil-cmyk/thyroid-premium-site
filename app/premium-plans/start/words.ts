/** The words around the questions. The questions themselves are in quiz.ts. */
import { PRO } from "../plans";

export const NAV = {
  change: "Change plan",
  back: "Back",
  next: "Next",
  regular: "Regular price",
  now: "Price now",
};

export const WEIGHT = { bar: "Weight in kg", less: "1 kg less", more: "1 kg more", none: "Not set yet" };

export const SEND = {
  button: "Save my answers",
  busy: "Saving",
  check: "Please check this answer.",
  bot: "Tap the box to go on.",
  privacy: "Privacy Policy",
};

export const FAILED = {
  title: "We could not save your answers",
  text: "They are still on this page. Try again, or go on to payment and send me your details on WhatsApp.",
  again: "Try again",
  pay: "Go on to payment",
  chat: "Message me on WhatsApp",
};

export const STOP = {
  under18: {
    title: "These plans are for 18 and over",
    text: "Thank you for telling me. Before you try to lose weight, please talk to a parent and a doctor.",
    fix: "Change my age",
  },
  doctor: {
    title: "Please speak to your doctor first",
    text: "Your health comes first. Ask your doctor if a diet and workout plan is right for you now. Then message me.",
    fix: "Change my answer",
    chat: "Message me on WhatsApp",
  },
  plans: "Back to the plans",
};

export const PAY = {
  thanks: "Thank you",
  saved: "Your answers are saved. One step left.",
  notSaved: "Your answers did not reach me. After you pay, send me your details on WhatsApp.",
  from: "Your answers",
  proOnly: `The abs builder and the muscle schedule are only in ${PRO.name}.`,
  seePro: `See ${PRO.name}`,
  number: "Use the same WhatsApp number when you pay.",
  when: "Your first diet plan, workout plan and app login come within 3 working days of payment, to the number or email you gave.",
  again: "Answer the questions again",
};

export const REFUND = { text: "The fee is not refunded.", link: "No-Refund Policy", href: "/refund-policy" };

export const NO_SCRIPT = {
  text: "The questions need JavaScript. You can pay here, then send me your details on WhatsApp.",
  chat: "Message me on WhatsApp",
};
