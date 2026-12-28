import RevealOnScroll from "@/app/decode/RevealOnScroll";
import SaleSwitch from "./SaleSwitch";
import AppPreview from "./sections/AppPreview";
import Coach from "./sections/Coach";
import Faq from "./sections/Faq";
import Hero from "./sections/Hero";
import HowItStarts from "./sections/HowItStarts";
import Inside from "./sections/Inside";
import LastCall from "./sections/LastCall";
import Method from "./sections/Method";
import Plans from "./sections/Plans";
import ResultsWall from "./sections/ResultsWall";
import StickyBar from "./sections/StickyBar";
import WhoFor from "./sections/WhoFor";
import WhyPlansFail from "./sections/WhyPlansFail";
import WorkOn from "./sections/WorkOn";
import { ButtonRow } from "./ui";

/**
 * /premium-plans: two 3-month fat loss plans for men and women, paid without a
 * call. Its look is the shared night look; its words, prices and client data
 * are its own (copy.ts, plans.ts, results.ts).
 *
 * Bands take turns: band-sand is dark, band-clinic is light.
 */
export default function PremiumPlansPage() {
  return (
    <main className="theme-decode theme-clinic decode-premium look-night premium-plans" suppressHydrationWarning>
      <SaleSwitch />
      <RevealOnScroll />
      <Hero />
      <div className="band-sand">
        <Method />
      </div>
      <div className="band-clinic">
        <ResultsWall />
        <ButtonRow />
      </div>
      <div className="band-sand">
        <WorkOn />
      </div>
      <div className="band-clinic">
        <WhyPlansFail />
      </div>
      <div className="band-sand">
        <Inside />
      </div>
      <div className="band-clinic">
        <AppPreview />
        <ButtonRow />
      </div>
      <div className="band-sand">
        <Plans />
      </div>
      <div className="band-clinic">
        <HowItStarts />
      </div>
      <div className="band-sand">
        <Coach />
      </div>
      <div className="band-clinic">
        <WhoFor />
      </div>
      <div className="band-sand">
        <Faq />
      </div>
      <div className="band-sand">
        <LastCall />
      </div>
      <StickyBar />
    </main>
  );
}
