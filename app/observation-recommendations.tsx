import { useId } from "react";
import { getObservationRecommendations } from "./observation-sop";
import type { ObservationContext } from "./observation-sop";
import "./observation-recommendations.css";

export { FINDING_LABELS } from "./observation-sop";

export function ObservationRecommendations(props: ObservationContext) {
  const headingId = useId();
  const { actions, context } = getObservationRecommendations(props);

  return (
    <section className="sop-recommendations field-wide" aria-labelledby={headingId}>
      <h3 id={headingId}>Rekomendasi tindakan</h3>
      <p aria-live="polite">{context}</p>
      {actions.length ? (
        <ul>
          {actions.map(({ title, detail, source }) => (
            <li key={title}>
              <strong>{title}</strong>
              <p>{detail}</p>
              {source && <small>SOP P4S Sirtanio · {source}</small>}
            </li>
          ))}
        </ul>
      ) : (
        <p>Catat kondisi lapangan. Rekomendasi muncul sesuai umur tanaman dan temuan yang dipilih.</p>
      )}
    </section>
  );
}
