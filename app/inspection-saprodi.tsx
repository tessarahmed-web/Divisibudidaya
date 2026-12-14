import { useId, useRef } from "react";
import type { Loan, SaprodiRecommendation } from "./operations-types";
import { SAPRODI_ITEMS, saprodiUnit } from "./saprodi";
import "./inspection-saprodi.css";

export type RecommendationDraft = Omit<SaprodiRecommendation, "quantity"> & { quantity: string };

const numberFormatter = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 6 });

function VerifiedRecommendation({ loan }: { loan: Loan }) {
  return (
    <p className="ops-saprodi-verification">
      <span className="status-badge status-ok">Terverifikasi</span>
      <span>Realisasi {numberFormatter.format(loan.quantity)} {loan.unit}</span>
    </p>
  );
}

export function InspectionSaprodiChecklist({ drafts, onChange, loans }: {
  drafts: RecommendationDraft[];
  onChange: (drafts: RecommendationDraft[]) => void;
  loans: Loan[];
}) {
  const unchecked = useRef(new Map<string, RecommendationDraft>());
  const selectedItems = new Map(drafts.map((draft) => [draft.item, draft]));
  const verified = new Map(loans.map((loan) => [loan.recommendationId, loan]));

  function toggle(item: string) {
    const selected = selectedItems.get(item);
    if (selected) {
      unchecked.current.set(item, selected);
      onChange(drafts.filter((draft) => draft.id !== selected.id));
    } else {
      onChange([...drafts, unchecked.current.get(item) ?? { id: crypto.randomUUID(), item, quantity: "", unit: saprodiUnit(item) ?? "" }]);
    }
  }

  function update(id: string, values: Partial<RecommendationDraft>) {
    onChange(drafts.map((draft) => draft.id === id ? { ...draft, ...values } : draft));
  }

  return (
    <fieldset className="field-wide ops-saprodi-checklist">
      <legend>Rekomendasi saprodi (opsional)</legend>
      <div className="ops-saprodi-options">
        {SAPRODI_ITEMS.map((item) => {
          const selected = selectedItems.get(item);
          return (
            <label key={item}>
              <input type="checkbox" checked={!!selected} disabled={!!selected && verified.has(selected.id)} onChange={() => toggle(item)} />
              {item}
            </label>
          );
        })}
      </div>
      {drafts.length > 0 && (
        <ul className="ops-saprodi-rows">
          {drafts.map((draft) => {
            const loan = verified.get(draft.id);
            const hasFixedUnit = saprodiUnit(draft.item) !== undefined;
            return (
              <li key={draft.id}>
                <strong>{draft.item}</strong>
                {loan && <VerifiedRecommendation loan={loan} />}
                <div className="form-grid">
                  {draft.item === "Lainnya" && (
                    <label className="field field-wide">Nama saprodi
                      <input type="text" value={draft.detail ?? ""} disabled={!!loan} maxLength={120} required onChange={(event) => update(draft.id, { detail: event.target.value })} />
                    </label>
                  )}
                  <label className="field">Jumlah rekomendasi
                    <input aria-label={`Jumlah rekomendasi ${draft.item}`} type="number" min="0" max="1000000" step="any" inputMode="decimal" value={draft.quantity} disabled={!!loan} required onChange={(event) => update(draft.id, { quantity: event.target.value })} />
                  </label>
                  <label className="field">Satuan
                    <input aria-label={`Satuan ${draft.item}`} type="text" value={draft.unit} readOnly={hasFixedUnit} disabled={!!loan} maxLength={40} required={!hasFixedUnit} onChange={(event) => update(draft.id, { unit: event.target.value })} />
                  </label>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}

export function InspectionSaprodiDetails({ recommendations, loans }: {
  recommendations: SaprodiRecommendation[];
  loans: Loan[];
}) {
  const heading = useId();
  const verified = new Map(loans.map((loan) => [loan.recommendationId, loan]));

  return (
    <section className="ops-saprodi-checklist ops-saprodi-details" aria-labelledby={heading}>
      <h3 id={heading}>Rekomendasi saprodi</h3>
      <ul className="ops-saprodi-rows">
        {recommendations.map((item) => {
          const loan = verified.get(item.id);
          return (
            <li key={item.id}>
              <strong>{item.detail ? `${item.item} · ${item.detail}` : item.item}</strong>
              <p>Rekomendasi {numberFormatter.format(item.quantity)} {item.unit}</p>
              {loan ? <VerifiedRecommendation loan={loan} /> : <p><span className="status-badge status-pending">Menunggu verifikasi</span></p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
