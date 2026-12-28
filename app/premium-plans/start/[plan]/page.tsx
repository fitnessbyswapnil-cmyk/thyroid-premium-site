import type { Metadata } from "next";
import { WHO } from "../../copy";
import { PLANS, QUESTION_LINK, payButton, payHref, payLine, type Plan } from "../../plans";
import SaleSwitch from "../../SaleSwitch";
import { Price } from "../../ui";
import StartQuiz from "../StartQuiz";
import { NO_SCRIPT, REFUND } from "../words";

/** The questions between a plan button and the payment, one page per plan. */
export const dynamicParams = false;
export const generateStaticParams = () => PLANS.map((p) => ({ plan: p.id }));

type Props = { params: Promise<{ plan: string }> };

const planOf = async (params: Props["params"]): Promise<Plan> => {
  const { plan } = await params;
  return PLANS.find((p) => p.id === plan) ?? PLANS[0];
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const plan = await planOf(params);
  return { title: `Start ${plan.name} | Swapnil Umbarkar`, robots: { index: false, follow: false } };
}

export default async function StartPage({ params }: Props) {
  const plan = await planOf(params);
  return (
    <main className="theme-decode theme-clinic decode-premium look-night premium-plans" suppressHydrationWarning>
      <SaleSwitch />
      <div className="band-sand pp-q">
        <StartQuiz planId={plan.id} />
        <noscript>
          <style>{".pp-q__app{display:none}"}</style>
          <div className="pp-q__col pp-q__plain">
            <h1 className="pp-q__ask">{plan.name}</h1>
            <p className="pp-q__big">
              <Price amount={plan.launch} />
            </p>
            <p className="pp-q__help">{NO_SCRIPT.text}</p>
            <p className="pp-q__help">{WHO.doctor}</p>
            <a className="cta-button cta-pill pp-q__go" href={payHref(plan)} rel="noopener">
              {payButton(plan)}
            </a>
            <p className="pp-q__small">{payLine(plan)}</p>
            <p className="pp-q__small">
              <a className="pp-q__link" href={QUESTION_LINK} rel="noopener">
                {NO_SCRIPT.chat}
              </a>
            </p>
            <p className="pp-q__small">
              {REFUND.text}{" "}
              <a className="pp-q__link" href={REFUND.href}>
                {REFUND.link}
              </a>
            </p>
          </div>
        </noscript>
      </div>
    </main>
  );
}
