/**
 * "How I read your report" (owner's brief, 24-Dec-2026), in the coach band just
 * before CoachIntro: a drawn example of a lab report and three taps that move
 * the highlight in the order he reads it.
 *
 * The report is drawn, not a photo, and it is nobody's: the values are made up
 * and the sheet says "Example report". It carries no reference range, no flag
 * and no word on whether a value is good or bad.
 *
 * The taps are native radios and the highlight is CSS (`:has()`,
 * premium/report-read.css), so nothing here runs in the browser. Without
 * `:has()` she sees the first line. The lines share one grid cell, so the
 * block keeps its height from tap to tap.
 */
const ROWS = [
  { test: "TSH", value: "3.4", unit: "µIU/mL", read: "tsh" },
  { test: "T3", value: "1.1", unit: "ng/mL", read: "t3t4" },
  { test: "T4", value: "7.6", unit: "µg/dL", read: "t3t4" },
] as const;

/** The three taps, in the order he reads. The words are the owner's. */
const READS = [
  { id: "tsh", tap: "TSH", line: "What most people look at first." },
  { id: "t3t4", tap: "T3 and T4", line: "I look at these with it, not TSH alone." },
  { id: "week", tap: "Your week", line: "Then food, sleep, stress and training. That is where the blocker usually shows." },
] as const;

export default function ReportRead() {
  return (
    <section className="report-read px-4 md:px-6" aria-labelledby="report-heading">
      <div className="mx-auto w-full max-w-[560px]">
        <header className="section-header dp-head" data-reveal>
          <h2 id="report-heading" className="section-title mx-auto">
            How I <span className="decode-gold">read</span> your report
          </h2>
        </header>

        <div className="report-body">
          <div className="report-sheet">
            <table>
              <caption>Example report</caption>
              <tbody>
                {ROWS.map((row) => (
                  <tr key={row.test} data-part={row.read}>
                    <th scope="row">{row.test}</th>
                    <td className="report-value">{row.value}</td>
                    <td className="report-unit">{row.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="report-note" data-part="week">
              Your week: <span>food, sleep, stress, training</span>
            </p>
          </div>

          <fieldset className="report-taps">
            <legend className="sr-only">How I read your report</legend>
            {READS.map((read, i) => (
              <label key={read.id} className="report-tap">
                <input type="radio" name="report-read" value={read.id} defaultChecked={i === 0} aria-describedby={`report-line-${read.id}`} />
                <span>{read.tap}</span>
              </label>
            ))}
          </fieldset>

          <div className="report-lines">
            {READS.map((read) => (
              <p key={read.id} id={`report-line-${read.id}`} data-line={read.id}>{read.line}</p>
            ))}
          </div>
        </div>

        <p className="report-doctor">Your doctor treats the thyroid. I coach the food, training and habits around it.</p>
      </div>
    </section>
  );
}
