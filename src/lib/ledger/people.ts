/**
 * Household people (PRD §2.2, Appendix A "Household & persons"): nicknames
 * only, with a role. Birth dates and other personal details are not asked for.
 */
import { newId, type Id } from "../ids";
import { appendAudit, cleanNickname, InvalidWorkspaceContentError } from "../workspace";
import { PERSON_ROLES, type Person, type PersonRole, type WorkspaceDocument } from "../workspace/schema";
import { ChangeError } from "./errors";

export const PERSON_ROLE_LABELS: Record<PersonRole, string> = {
  adult: "Adult in the household",
  dependent: "Dependent (for example a child)",
  beneficiary: "Outside the household (someone you support)",
};

export interface PersonInput {
  readonly nickname: string;
  readonly role: PersonRole;
}

function cleanPersonName(raw: string): string {
  try {
    return cleanNickname(raw);
  } catch (error) {
    if (error instanceof InvalidWorkspaceContentError) throw new ChangeError("Enter a name of up to 80 characters.");
    throw error;
  }
}

function checkRole(role: PersonRole): PersonRole {
  if (!PERSON_ROLES.includes(role)) throw new ChangeError("Choose who this person is.");
  return role;
}

export function addPerson(doc: WorkspaceDocument, input: PersonInput, now: Date = new Date()): { doc: WorkspaceDocument; person: Person } {
  const nickname = cleanPersonName(input.nickname);
  const role = checkRole(input.role);
  if (doc.persons.some((p) => p.nickname.toLowerCase() === nickname.toLowerCase())) {
    throw new ChangeError(`There is already someone called "${nickname}". Use a different name so they can be told apart.`);
  }
  const person: Person = { id: newId("person"), nickname, role, inHousehold: role !== "beneficiary", activeFrom: null, activeTo: null };
  return { doc: appendAudit({ ...doc, persons: [...doc.persons, person] }, "person.added", "Person added.", now), person };
}

export function updatePerson(doc: WorkspaceDocument, id: Id<"person">, input: PersonInput, now: Date = new Date()): WorkspaceDocument {
  const existing = doc.persons.find((p) => p.id === id);
  if (!existing) throw new ChangeError("That person is no longer in this workspace.");
  const nickname = cleanPersonName(input.nickname);
  const role = checkRole(input.role);
  if (doc.persons.some((p) => p.id !== id && p.nickname.toLowerCase() === nickname.toLowerCase())) {
    throw new ChangeError(`There is already someone called "${nickname}".`);
  }
  if (nickname === existing.nickname && role === existing.role) return doc;
  const updated: Person = { ...existing, nickname, role, inHousehold: role !== "beneficiary" };
  return appendAudit({ ...doc, persons: doc.persons.map((p) => (p.id === id ? updated : p)) }, "person.updated", "Person details changed.", now);
}

/** Refuses while the person owns an account, so no account silently loses its owner. */
export function removePerson(doc: WorkspaceDocument, id: Id<"person">, now: Date = new Date()): WorkspaceDocument {
  const person = doc.persons.find((p) => p.id === id);
  if (!person) throw new ChangeError("That person is no longer in this workspace.");
  const owned = doc.accounts.filter((a) => a.ownerIds.includes(id));
  if (owned.length > 0) {
    const names = owned.slice(0, 3).map((a) => a.nickname).join(", ");
    throw new ChangeError(
      `${person.nickname} is an owner of ${owned.length === 1 ? "1 account" : `${owned.length} accounts`} (${names}${owned.length > 3 ? ", …" : ""}). Change the owners of those accounts first.`,
    );
  }
  // Their pay, tax and pensions would be lost silently, so the owner removes those first.
  const jobs = doc.jobs.filter((j) => j.personId === id).length;
  const pensions = doc.pensionIncomes.filter((p) => p.personId === id).length + doc.pensionPots.filter((p) => p.personId === id).length;
  if (jobs + pensions > 0) throw new ChangeError(`${person.nickname} has ${[jobs > 0 ? "pay" : null, pensions > 0 ? "pension" : null].filter(Boolean).join(" and ")} details in Pay & retirement. Remove those first.`);
  if (doc.retirement?.people.some((p) => p.personId === id)) throw new ChangeError(`${person.nickname} is in your retirement plan. Take them out of it first.`);
  const plannedItems = doc.plannedItems.map((p) => (p.personId === id ? { ...p, personId: null } : p));
  return appendAudit({ ...doc, persons: doc.persons.filter((p) => p.id !== id), taxProfiles: doc.taxProfiles.filter((p) => p.personId !== id), plannedItems }, "person.removed", "Person removed.", now);
}
