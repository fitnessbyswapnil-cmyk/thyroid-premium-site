import { STICKY } from "../copy";
import LaunchOnly from "../LaunchOnly";
import { FROM_PRICE, SALE_NAME, rupees } from "../plans";
import { Arrow, Price } from "../ui";
import StickyShell from "./StickyShell";

const [before, after] = STICKY.text.split(rupees(FROM_PRICE));

/** The phone bar: the lowest price, the sale while it runs, and one button down to the plans. */
export default function StickyBar() {
  return (
    <StickyShell>
      <p className="pp-sticky__text">
        {before}
        <span className="pp-sticky__price">
          <Price amount={FROM_PRICE} />
          <LaunchOnly>
            {" "}
            <span className="pp-sticky__sale">{SALE_NAME}</span>
          </LaunchOnly>
        </span>
        {after}
      </p>
      <a href="#plans" className="cta-button cta-pill pp-sticky__button" style={{ textDecoration: "none" }}>
        {STICKY.button}
        <Arrow />
      </a>
    </StickyShell>
  );
}
