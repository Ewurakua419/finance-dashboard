"use client";

import { useId, useState, type FormEvent } from "react";
import { addPerson, PERSON_ROLE_LABELS, removePerson, updatePerson } from "@/lib/ledger";
import type { SessionSnapshot } from "@/lib/session/controller";
import { PERSON_ROLES, type Person, type PersonRole } from "@/lib/workspace/schema";
import { Dialog } from "@/components/session/Dialog";
import { useSessionController } from "@/components/session/SessionProvider";

type OpenSnapshot = Extract<SessionSnapshot, { kind: "open" }>;

function PersonDialog({ person, onClose }: { person: Person | null; onClose: () => void }) {
  const controller = useSessionController();
  const id = useId();
  const [nickname, setNickname] = useState(person?.nickname ?? "");
  const [role, setRole] = useState<PersonRole>(person?.role ?? "adult");
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!controller) return;
    const input = { nickname, role };
    const result = person
      ? controller.apply(`Change ${person.nickname}`, (d, now) => ({ doc: updatePerson(d, person.id, input, now), value: null }))
      : controller.apply(`Add ${nickname.trim() || "person"}`, (d, now) => ({ doc: addPerson(d, input, now).doc, value: null }));
    if (result.ok) onClose();
    else setError(result.message);
  }

  return (
    <Dialog title={person ? "Change person" : "Add a person"} description="Use a nickname or first name. Birth dates and other personal details are not needed." onClose={onClose} testId="person-dialog">
      <form onSubmit={submit} className="form" noValidate>
        <div className="field">
          <label htmlFor={`${id}-name`}>Name</label>
          <input id={`${id}-name`} value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={80} autoComplete="off" data-testid="person-name" />
        </div>
        <fieldset className="radio-row radio-column">
          <legend>Who is this?</legend>
          {PERSON_ROLES.map((r) => (
            <label key={r}>
              <input type="radio" name={`${id}-role`} checked={role === r} onChange={() => setRole(r)} data-testid={`person-role-${r}`} /> {PERSON_ROLE_LABELS[r]}
            </label>
          ))}
        </fieldset>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="button-row">
          <button type="submit" className="button" data-testid="save-person">{person ? "Save changes" : "Add person"}</button>
          <button type="button" className="button button-secondary" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Dialog>
  );
}

/** Household people (PRD §2.2): who owns accounts, and who the household supports. */
export function PeopleSection({ session }: { session: OpenSnapshot }) {
  const controller = useSessionController();
  const doc = session.document;
  const [editing, setEditing] = useState<Person | "new" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const busy = session.busy !== null;

  function remove(person: Person) {
    if (!controller) return;
    if (!window.confirm(`Remove ${person.nickname} from this workspace? You can undo this.`)) return;
    const result = controller.apply(`Remove ${person.nickname}`, (d, now) => ({ doc: removePerson(d, person.id, now), value: null }));
    setMessage(result.ok ? null : result.message);
  }

  const ownedCount = (person: Person) => doc.accounts.filter((a) => a.ownerIds.includes(person.id)).length;

  return (
    <section className="card" aria-labelledby="people-heading" data-testid="people-section">
      <h2 id="people-heading">People</h2>
      <p className="field-note">Add the people in your household so accounts can show who owns them, including joint accounts.</p>
      {doc.persons.length === 0 ? (
        <p className="muted" data-testid="no-people">No people added yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="table" data-testid="people-table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Who</th>
                <th scope="col">Accounts owned</th>
                <th scope="col"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {doc.persons.map((p) => (
                <tr key={p.id} data-testid="person-row">
                  <td>{p.nickname}</td>
                  <td>{PERSON_ROLE_LABELS[p.role]}</td>
                  <td>{ownedCount(p)}</td>
                  <td>
                    <div className="button-row">
                      <button type="button" className="button button-secondary" disabled={busy} onClick={() => setEditing(p)}>Change</button>
                      <button type="button" className="button button-secondary" disabled={busy} onClick={() => remove(p)}>Remove</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {message && <p className="form-error" role="alert" data-testid="people-message">{message}</p>}
      <div className="button-row">
        <button type="button" className="button button-secondary" disabled={busy} onClick={() => setEditing("new")} data-testid="add-person">Add a person</button>
      </div>
      {editing && <PersonDialog person={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}
