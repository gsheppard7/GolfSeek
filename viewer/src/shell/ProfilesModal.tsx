import { useEffect, useRef, useState } from "react";
import type { Club, GolferMiss } from "../round";
import { InfoDisclosure } from "../modes/InfoDisclosure";
import "../modes/panels.css";
import {
  deleteProfileApi,
  fetchProfile,
  fetchProfiles,
  saveProfileApi,
  type FullProfile,
  type ProfileSummary,
  type SkillPreset,
} from "../plannerApi";

const YARD_COLUMNS = [
  ["typical_carry_yd", "Carry (yd)"],
  ["typical_total_yd", "Total (yd)"],
  ["max_carry_yd", "Max carry"],
  ["carry_std_yd", "Carry ±"],
  ["lateral_std_yd", "Side ±"],
] as const;

export function ProfilesModal({
  open,
  activeId,
  onClose,
  onSelect,
}: {
  open: boolean;
  activeId: string;
  onClose: () => void;
  onSelect: (profile: FullProfile) => void;
}) {
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [presets, setPresets] = useState<Record<string, SkillPreset>>({});
  const [editing, setEditing] = useState<FullProfile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Quick-create state
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDriver, setNewDriver] = useState("250");
  const [newSkill, setNewSkill] = useState("mid");
  const [newHandicap, setNewHandicap] = useState("12");
  const [newHandedness, setNewHandedness] = useState<"right" | "left">("right");

  useEffect(() => {
    if (!open) return;
    setError("");
    setNotice("");
    setCreating(false);
    Promise.all([fetchProfiles(), fetchProfile(activeId)])
      .then(([list, active]) => {
        setProfiles(list.profiles);
        setPresets(list.skill_presets || {});
        setEditing(active);
      })
      .catch((err) => setError(String(err)));
  }, [open, activeId]);

  // Focus moves in on open, stays inside, and returns to the control that opened the dialog.
  const card = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    card.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      // Map shortcuts listen on the window, one step above the document.
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        close.current();
        return;
      }
      if (event.key !== "Tab" || !card.current) return;
      const items = [...card.current.querySelectorAll<HTMLElement>("button, input, select, summary")].filter(
        (item) => !item.matches(":disabled") && item.getClientRects().length > 0,
      );
      if (!items.length) return;
      const [first, last] = [items[0], items[items.length - 1]];
      const active = document.activeElement;
      const outside = !card.current.contains(active);
      if (event.shiftKey && (outside || active === first || active === card.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (outside || active === last)) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [open]);

  if (!open) return null;

  async function pickProfile(id: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const full = await fetchProfile(id);
      setEditing(full);
      setCreating(false);
      onSelect(full);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  async function createProfile() {
    if (!newName.trim()) {
      setError("Enter a name for the new golfer.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const created = await saveProfileApi({
        name: newName.trim(),
        copy_from: activeId,
        scale_driver_carry_yd: Number(newDriver) || 250,
        skill_level: newSkill,
        apply_skill_preset: true,
        handicap: newHandicap.trim() === "" ? null : Number(newHandicap),
        handedness: newHandedness,
      });
      const list = await fetchProfiles();
      setProfiles(list.profiles);
      setEditing(created);
      setCreating(false);
      setNewName("");
      onSelect(created);
      setNotice(`Created and switched to ${created.name}.`);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveChanges() {
    if (!editing) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await saveProfileApi({
        id: editing.id,
        name: editing.name,
        handicap: editing.handicap,
        handedness: editing.handedness,
        skill_level: editing.skill_level,
        miss: editing.miss,
        clubs: editing.clubs,
      });
      const list = await fetchProfiles();
      setProfiles(list.profiles);
      setEditing(saved);
      onSelect(saved);
      setNotice(`Saved ${saved.name}.`);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  async function removeProfile(id: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await deleteProfileApi(id);
      setProfiles(res.profiles);
      if (editing?.id === id) {
        const fallback = await fetchProfile("default");
        setEditing(fallback);
        onSelect(fallback);
      }
      setNotice("Profile deleted.");
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  function updateClub(clubId: string, key: keyof Club, value: number) {
    if (!editing) return;
    setEditing({
      ...editing,
      clubs: editing.clubs.map((c) => (c.id === clubId ? { ...c, [key]: value, source: "entered_in_viewer" } : c)),
    });
  }

  function updateMiss(patch: Partial<GolferMiss>) {
    if (!editing) return;
    setEditing({ ...editing, miss: { ...editing.miss, ...patch } });
  }

  const flightClubs = editing?.clubs.filter((c) => c.flight !== "not_modeled") ?? [];

  return (
    <div
      className="gs-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Golfer profiles"
      onClick={onClose}
    >
      <div ref={card} className="profiles-modal gs-panel" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <span className="eyebrow">Golfer Profiles</span>
            <h2>Yardages &amp; tendencies</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close profiles">
            Close
          </button>
        </header>

        <div className="profiles-layout">
          <aside className="profiles-sidebar">
            <button
              type="button"
              className="primary full-width"
              onClick={() => {
                setCreating(true);
                setError("");
                setNotice("");
              }}
            >
              + New golfer
            </button>
            <ul className="profile-list">
              {profiles.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className={p.id === editing?.id && !creating ? "profile-item is-active" : "profile-item"}
                    onClick={() => void pickProfile(p.id)}
                  >
                    <strong>{p.name}</strong>
                    <small>
                      {p.driver_carry_yd ? `${Math.round(p.driver_carry_yd)} yd driver` : `${p.club_count} clubs`}
                      {p.handicap != null ? ` · HCP ${p.handicap}` : ""}
                      {` · ${Math.round(p.miss.execution_rate * 100)}% exec`}
                    </small>
                  </button>
                  {p.id !== "default" && (
                    <button
                      type="button"
                      className="profile-delete"
                      title={`Delete ${p.name}`}
                      aria-label={`Delete ${p.name}`}
                      disabled={busy}
                      onClick={() => void removeProfile(p.id)}
                    >
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <InfoDisclosure badge="Local" label="Where profiles are saved">
              <p>
                Profiles are saved locally in <code>players/</code> and switch distances and dispersion everywhere in
                the app.
              </p>
            </InfoDisclosure>
          </aside>

          <div className="profiles-main">
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {notice && (
              <p className="ok" role="status">
                {notice}
              </p>
            )}

            {creating ? (
              <div className="profile-create">
                <h3>Create a golfer profile</h3>
                <p className="note">
                  Starts from your current club set and scales every club proportionally to the target driver carry. You
                  can tweak individual clubs right after.
                </p>
                <div className="form-grid">
                  <label>
                    Name
                    <input
                      placeholder="e.g. Weekend Mid-HCP"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                    />
                  </label>
                  <label>
                    Driver carry (yd)
                    <input type="number" min="100" max="380" value={newDriver} onChange={(e) => setNewDriver(e.target.value)} />
                  </label>
                  <label>
                    Skill preset
                    <select value={newSkill} onChange={(e) => setNewSkill(e.target.value)}>
                      {Object.entries(presets).map(([key, preset]) => (
                        <option key={key} value={key}>
                          {preset.label} ({Math.round(preset.execution_rate * 100)}% exec)
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Handicap (optional)
                    <input type="number" step="0.1" value={newHandicap} onChange={(e) => setNewHandicap(e.target.value)} />
                  </label>
                  <label>
                    Handedness
                    <select value={newHandedness} onChange={(e) => setNewHandedness(e.target.value as "right" | "left")}>
                      <option value="right">Right-handed</option>
                      <option value="left">Left-handed</option>
                    </select>
                  </label>
                </div>
                <div className="controls">
                  <button type="button" className="primary" disabled={busy} onClick={() => void createProfile()}>
                    Create &amp; use golfer
                  </button>
                  <button type="button" onClick={() => setCreating(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : editing ? (
              <div className="profile-editor">
                <div className="form-grid">
                  <label>
                    Profile name
                    <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                  </label>
                  <label>
                    Handicap
                    <input
                      type="number"
                      step="0.1"
                      value={editing.handicap ?? ""}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          handicap: e.target.value.trim() === "" ? null : Number(e.target.value),
                        })
                      }
                    />
                  </label>
                  <label>
                    Handedness
                    <select
                      value={editing.handedness}
                      onChange={(e) => setEditing({ ...editing, handedness: e.target.value as "right" | "left" })}
                    >
                      <option value="right">Right-handed</option>
                      <option value="left">Left-handed</option>
                    </select>
                  </label>
                  <label>
                    Miss long / short (yd)
                    <input
                      type="number"
                      step="0.5"
                      value={editing.miss.distance_bias_yd}
                      onChange={(e) => updateMiss({ distance_bias_yd: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    Miss right / left (yd)
                    <input
                      type="number"
                      step="0.5"
                      value={editing.miss.lateral_bias_yd}
                      onChange={(e) => updateMiss({ lateral_bias_yd: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    Consistency / execution (%)
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={Math.round(editing.miss.execution_rate * 100)}
                      onChange={(e) =>
                        updateMiss({ execution_rate: Math.min(100, Math.max(0, Number(e.target.value))) / 100 })
                      }
                    />
                  </label>
                </div>

                <h3>Club yardages &amp; dispersion</h3>
                <div className="club-table-wrap">
                  <table className="club-table">
                    <thead>
                      <tr>
                        <th>Club</th>
                        {YARD_COLUMNS.map(([key, label]) => (
                          <th key={key}>{label}</th>
                        ))}
                        <th>Mishit %</th>
                      </tr>
                    </thead>
                    <tbody>
                      {flightClubs.map((club) => (
                        <tr key={club.id}>
                          <th>{club.name}</th>
                          {YARD_COLUMNS.map(([key, label]) => (
                            <td key={key} data-label={label}>
                              <input
                                type="number"
                                aria-label={`${club.name} ${label}`}
                                value={club[key] ?? ""}
                                onChange={(e) => updateClub(club.id, key, Number(e.target.value))}
                              />
                            </td>
                          ))}
                          <td data-label="Mishit %">
                            <input
                              type="number"
                              aria-label={`${club.name} Mishit %`}
                              min="0"
                              max="100"
                              value={Math.round((club.mishit_probability ?? 0) * 100)}
                              onChange={(e) =>
                                updateClub(
                                  club.id,
                                  "mishit_probability",
                                  Math.min(100, Math.max(0, Number(e.target.value))) / 100,
                                )
                              }
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="controls">
                  <button type="button" className="primary" disabled={busy} onClick={() => void saveChanges()}>
                    {busy ? "Saving…" : "Save profile"}
                  </button>
                  <button type="button" onClick={onClose}>
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <p>Loading golfer profiles…</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
