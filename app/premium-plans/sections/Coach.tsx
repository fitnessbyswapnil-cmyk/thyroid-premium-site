import Image from "next/image";
import { DECODE_CERTS } from "@/app/decode/certificates";
import { COACH_IMAGE, COACH_NAME } from "@/app/lib/authority";
import { COACH, COACH_LINE } from "../copy";
import { SectionHead } from "../ui";
import Certificates from "./Certificates";

const [FIRST, LAST] = COACH_NAME.split(" ");
const CERTS = DECODE_CERTS.filter(({ id }) => id === "ace" || id === "infs" || id === "aha-bls");

/** A portrait page: his photo with his name set large across it, a hello,
 *  three lines, and three certificates that open full size. */
export default function Coach() {
  return (
    <section className="pp-coach px-4 md:px-6" aria-labelledby="pp-coach-heading">
      <div className="pp-coach-grid">
        <SectionHead id="pp-coach-heading" label={COACH.label} title={COACH.title} />
        <div className="pp-coach-portrait">
          <div className="pp-coach-photo" data-reveal="self">
            <Image
              src={COACH_IMAGE}
              alt={COACH_NAME}
              fill
              sizes="(max-width: 767px) 100vw, (max-width: 1023px) 380px, 600px"
              className="object-cover"
              loading="lazy"
            />
          </div>
          <p className="pp-coach-who" data-reveal="self">
            <span className="pp-coach-name">
              <span className="pp-coach-word">
                <span>{FIRST}</span>
              </span>{" "}
              <span className="pp-coach-word">
                <span>{LAST}</span>
              </span>
            </span>{" "}
            <span className="pp-coach-role">{COACH_LINE}</span>
          </p>
        </div>
        <div className="pp-coach-body">
          <ul className="pp-coach-lines" data-reveal="self">
            {COACH.lines.map((line) => (
              <li key={line}>
                <span>{line}</span>
              </li>
            ))}
          </ul>
          <div className="pp-coach-certs" data-reveal="self">
            <Certificates certs={CERTS} />
          </div>
        </div>
      </div>
    </section>
  );
}
