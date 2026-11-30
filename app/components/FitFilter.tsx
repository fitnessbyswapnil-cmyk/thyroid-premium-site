// Qualification section — the page's lead-quality lever. Every "not for you"
// line repels a low-intent lead AND makes the right one trust the page more:
// refusing people is the most credible thing a page can do.
//
// The closing investment line names the programme price, because a blank
// price in her head defaults to cheap. It used to name a floor of Rs 25,000,
// set against the old Rs 25,000-30,000 pitches. The owner's price is now
// Rs 20,000 as standard within a Rs 15,000-30,000 range (C7 in
// audit/intended-flow.md), so a Rs 25,000 floor was false. The line states
// the C7 range. Trade-off, and the owner's call: a range that starts at
// Rs 15,000 shows the low number the old floor kept off the page. The other
// options are "Rs 20,000 as standard" or no number at all (as /decode does
// with SHOW_PROGRAMME_PRICE off).
const FOR_YOU = [
  "You take thyroid medicine daily but the weight won't move",
  "Or your reports say “normal” while your body disagrees",
  "Your day runs on meetings and family, not gym hours",
  "You're ready to fix this properly, with your reports on the table",
] as const;

const NOT_FOR_YOU = [
  "You want a free diet PDF",
  "You need a crash diet before a function next month",
  "You're not willing to look at your blood work",
] as const;

export default function FitFilter() {
  return (
    <section
      className="relative bg-[var(--bg-page)] py-9 md:py-12"
      aria-labelledby="fit-heading"
    >
      <div className="container-narrow relative z-10">
        <header className="section-header">
          <p className="section-label">An honest filter</p>
          <h2
            id="fit-heading"
            className="section-title mx-auto text-balance"
            style={{ maxWidth: "20ch" }}
          >
            This is not for everyone.
          </h2>
        </header>

        <div className="mx-auto grid max-w-[900px] grid-cols-1 gap-5 sm:grid-cols-2">
          <div className="rounded-2xl bg-white p-5 md:p-7">
            <p className="mb-4 text-[15px] font-extrabold text-[#1a7a3c]">
              This IS for you if
            </p>
            <ul className="space-y-3">
              {FOR_YOU.map((line) => (
                <li key={line} className="flex items-start gap-[10px]">
                  <span aria-hidden="true" className="flex-none font-extrabold text-[#1a7a3c]">
                    ✓
                  </span>
                  <span className="text-[14.5px] leading-[1.4] text-[var(--t1)]">{line}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl bg-white p-5 md:p-7">
            <p className="mb-4 text-[15px] font-extrabold text-[var(--red-cta)]">
              This is NOT for you if
            </p>
            <ul className="space-y-3">
              {NOT_FOR_YOU.map((line) => (
                <li key={line} className="flex items-start gap-[10px]">
                  <span aria-hidden="true" className="flex-none font-extrabold text-[var(--red-cta)]">
                    ✕
                  </span>
                  <span className="text-[14.5px] leading-[1.4] text-[var(--t1)]">{line}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Seriousness signal — filters on commitment without naming a price */}
        <p className="mx-auto mt-6 max-w-[70ch] text-center text-[14px] leading-[1.55] text-[var(--t2)]">
          My 3-month programmes{" "}
          <strong className="font-semibold text-[var(--t1)]">are &#8377;15,000&ndash;&#8377;30,000</strong>.
          The exact fee is quoted on the call, after the diagnosis &mdash; and
          the diagnosis is yours to keep either way.
        </p>
      </div>
    </section>
  );
}
