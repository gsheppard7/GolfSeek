import type { Club, GolferMiss } from "../round";

export function GolferFields({
  clubs,
  clubId,
  onClubId,
  miss,
  onMiss,
  onClub,
  onSave,
  busy,
  note,
}: {
  clubs: Club[];
  clubId: string;
  onClubId: (id: string) => void;
  miss: GolferMiss;
  onMiss: (miss: GolferMiss) => void;
  onClub: (id: string, key: keyof Club, value: number) => void;
  onSave: () => void;
  busy: boolean;
  note: string | null;
}) {
  const flight = clubs.filter((club) => club.flight !== "not_modeled");
  const club = flight.find((item) => item.id === clubId) || flight[0];
  return (
    <details className="golfer">
      <summary>Golfer</summary>
      <p className="note">Entered distances and miss tendencies. They are not a launch-monitor fitting.</p>
      <label>
        Miss long or short (yards, short is negative)
        <input
          type="number"
          value={miss.distance_bias_yd}
          onChange={(event) => onMiss({ ...miss, distance_bias_yd: Number(event.target.value) })}
        />
      </label>
      <label>
        Miss right or left (yards, left is negative)
        <input
          type="number"
          value={miss.lateral_bias_yd}
          onChange={(event) => onMiss({ ...miss, lateral_bias_yd: Number(event.target.value) })}
        />
      </label>
      <label>
        Execute the recommended shot (%)
        <input
          type="number"
          min={0}
          max={100}
          value={Math.round(miss.execution_rate * 100)}
          onChange={(event) => onMiss({ ...miss, execution_rate: Math.min(100, Math.max(0, Number(event.target.value))) / 100 })}
        />
      </label>
      {club && (
        <fieldset className="ranges">
          <legend>{club.name}</legend>
          <label>
            Club
            <select value={club.id} onChange={(event) => onClubId(event.target.value)}>
              {flight.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          {(
            [
              ["typical_carry_yd", "Typical carry"],
              ["typical_total_yd", "Typical total"],
              ["max_carry_yd", "Max carry"],
              ["max_total_yd", "Max total"],
              ["carry_std_yd", "Carry spread"],
              ["lateral_std_yd", "Side spread"],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                min={0}
                value={club[key] ?? ""}
                onChange={(event) => onClub(club.id, key, Number(event.target.value))}
              />
            </label>
          ))}
          <label>
            Mishit chance (%)
            <input
              type="number"
              min={0}
              max={100}
              value={Math.round((club.mishit_probability || 0) * 100)}
              onChange={(event) => onClub(club.id, "mishit_probability", Math.min(100, Math.max(0, Number(event.target.value))) / 100)}
            />
          </label>
          <p className="note">Wedges can be swung from about 5 yards out to this max. Other clubs are full swings.</p>
        </fieldset>
      )}
      <button type="button" onClick={onSave} disabled={busy}>
        Save golfer
      </button>
      {note && <p className="note">{note}</p>}
    </details>
  );
}
