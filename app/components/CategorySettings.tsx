"use client";

import { useState, type FormEvent } from "react";
import type { CategoryKind, RuleField } from "../lib/core/finance";
import type { Portfolio } from "../lib/core/model";
import {
  applyRuleToExisting, deleteCategory, deleteCategoryRule, saveCategory, saveCategoryRule,
  type BankAccount, type Category, type CategoryRule, type FinanceContext,
} from "../lib/finance-data";
import { bankAccountLabel } from "../lib/presentation/account-labels";
import { CategoryPicker, categoryLabel, KIND_CHOICES, KIND_LABELS, KIND_ORDER as KINDS } from "./CategoryPicker";
import { ConfirmButton, Drawer } from "./ui";
import { errorText } from "../lib/api";

const FIELD_LABELS: Record<RuleField, string> = { any: "Merchant or description", merchant: "Merchant", name: "Description" };

type Props = {
  context: FinanceContext;
  portfolio: Portfolio;
  categories: Category[];
  rules: CategoryRule[];
  accounts: BankAccount[];
  notify: (text: string, error?: boolean) => void;
  /** Called after any change so the page reloads categories, rules and (after applying a rule) transactions. */
  onChanged: (transactionsChanged?: boolean) => void;
  onClose: () => void;
};

type Run = (work: () => Promise<unknown>, success?: string, transactionsChanged?: boolean) => Promise<boolean>;

function CategoryRow({ category, context, run }: { category: Category; context: FinanceContext; run: Run }) {
  const [name, setName] = useState(category.name);
  const [emoji, setEmoji] = useState(category.emoji || "");
  // When the saved values change (after a save reloads the list), take them into a field only if
  // it hasn't been typed in since, so a save of one field never resets typing in the other.
  const saved = { name: category.name, emoji: category.emoji || "" };
  const [synced, setSynced] = useState(saved);
  if (synced.name !== saved.name || synced.emoji !== saved.emoji) {
    if (name === synced.name || name.trim() === saved.name) setName(saved.name);
    if (emoji === synced.emoji || emoji.trim() === saved.emoji) setEmoji(saved.emoji);
    setSynced(saved);
  }
  const saveName = () => {
    const next = name.trim();
    if (!next) { setName(category.name); return; }
    if (next !== category.name) void run(() => saveCategory(context, category.id, { name: next }), "Saved");
  };
  const saveEmoji = () => { if ((emoji.trim() || null) !== category.emoji) void run(() => saveCategory(context, category.id, { emoji: emoji.trim() }), "Saved"); };
  return (
    <div className="category-row">
      <input className="emoji-input" aria-label={`${category.name} emoji`} maxLength={8} value={emoji} placeholder="·" onChange={(event) => setEmoji(event.target.value)} onBlur={saveEmoji} />
      <input className="search" aria-label={`${category.name} name`} value={name} onChange={(event) => setName(event.target.value)} onBlur={saveName} />
      <select aria-label={`${category.name} kind`} value={category.kind} onChange={(event) => void run(() => saveCategory(context, category.id, { kind: event.target.value as CategoryKind }), "Saved")}>
        {KINDS.map((kind) => <option key={kind} value={kind}>{KIND_CHOICES[kind]}</option>)}
      </select>
      <ConfirmButton label={`Delete ${category.name}`} onConfirm={() => void run(() => deleteCategory(context, category.id), `Deleted ${category.name}`)} />
    </div>
  );
}

type RuleDraft = { matchText: string; matchField: RuleField; plaidAccountId: number | null; categoryId: number | null; setExcluded: boolean | null };

const EMPTY_RULE: RuleDraft = { matchText: "", matchField: "merchant", plaidAccountId: null, categoryId: null, setExcluded: null };

/**
 * A rule's fields, for adding a rule or editing one in place. Each action is a submit button;
 * `onSave` gets the draft and whether to apply the rule to past transactions too, and resolves
 * to whether it saved (a new-rule form then clears).
 */
function RuleForm({ title, initial, categories, accounts, portfolio, busy, actions, onSave, onCancel }: {
  title: string;
  initial: RuleDraft;
  categories: Category[];
  accounts: BankAccount[];
  portfolio: Portfolio;
  busy: boolean;
  actions: { label: string; apply: boolean }[];
  onSave: (draft: RuleDraft & { categoryId: number }, apply: boolean) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const set = (patch: Partial<RuleDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const ready = draft.matchText.trim() !== "" && draft.categoryId !== null && !busy;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const apply = submitter ? submitter.dataset.apply === "true" : actions[0].apply;
    if (!ready || draft.categoryId === null) return;
    if (await onSave({ ...draft, categoryId: draft.categoryId }, apply) && !onCancel) setDraft(initial);
  };
  return (
    <form className="inline-form" onSubmit={(event) => void submit(event)}>
      <strong>{title}</strong>
      <div className="fields">
        <label className="f">When
          <select value={draft.matchField} onChange={(event) => set({ matchField: event.target.value as RuleField })}>
            {(Object.keys(FIELD_LABELS) as RuleField[]).map((field) => <option key={field} value={field}>{FIELD_LABELS[field]}</option>)}
          </select>
        </label>
        <label className="f">contains
          <input value={draft.matchText} placeholder="e.g. Whole Foods" onChange={(event) => set({ matchText: event.target.value })} />
        </label>
        <label className="f full">On account
          <select value={draft.plaidAccountId ?? ""} onChange={(event) => set({ plaidAccountId: event.target.value ? Number(event.target.value) : null })}>
            <option value="">Any account</option>
            {accounts.map((account) => <option key={account.id} value={account.id}>{bankAccountLabel(account, portfolio, { full: true })}</option>)}
          </select>
        </label>
        <div className="full"><CategoryPicker categories={categories} value={draft.categoryId} onChange={(categoryId) => set({ categoryId })} label={`${title} category`} placeholder="Choose a category" /></div>
        <label className="check full"><input type="checkbox" checked={draft.setExcluded === true} onChange={(event) => set({ setExcluded: event.target.checked ? true : null })} /> Also exclude from cash flow</label>
      </div>
      <div className="inline-actions">
        {actions.map((action, index) => (
          <button key={action.label} type="submit" data-apply={String(action.apply)} className={`btn small${index === 0 && actions.length > 1 ? " primary" : ""}`} disabled={!ready}>{action.label}</button>
        ))}
        {onCancel && <button type="button" className="btn small link" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

/** "Manage categories": the household's categories (name, emoji, kind) and its auto-categorize rules. */
export function CategorySettings({ context, portfolio, categories, rules, accounts, notify, onChanged, onClose }: Props) {
  const [newName, setNewName] = useState("");
  const [newEmoji, setNewEmoji] = useState("");
  const [newKind, setNewKind] = useState<CategoryKind>("expense");
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const byId = new Map(categories.map((category) => [category.id, category]));
  const accountById = new Map(accounts.map((account) => [account.id, account]));

  const run: Run = async (work, success, transactionsChanged) => {
    try {
      await work();
      if (success) notify(success);
      onChanged(transactionsChanged);
      return true;
    } catch (reason) {
      notify(errorText(reason, "Something went wrong."), true);
      return false;
    }
  };

  const addCategory = async (event: FormEvent) => {
    event.preventDefault();
    if (!newName.trim() || busy) return;
    setBusy(true);
    const ok = await run(() => saveCategory(context, null, { name: newName, emoji: newEmoji.trim(), kind: newKind, sort: Math.max(0, ...categories.map((category) => category.sort)) + 10 }), `Added ${newName.trim()}`);
    setBusy(false);
    if (ok) { setNewName(""); setNewEmoji(""); }
  };

  /** Adds a rule (id null) or saves an edited one, then applies it to past transactions if asked. */
  const saveRule = async (id: number | null, draft: RuleDraft & { categoryId: number }, apply: boolean) => {
    if (busy) return false;
    setBusy(true);
    const ok = await run(async () => {
      const rule = await saveCategoryRule(context, id, draft);
      if (!apply) { notify(id === null ? "Rule added" : "Rule saved"); return; }
      const changed = await applyRuleToExisting(context, rule);
      notify(`Rule ${id === null ? "added" : "saved"}; ${changed} past transaction${changed === 1 ? "" : "s"} updated`);
    }, undefined, apply);
    setBusy(false);
    if (ok && id !== null) setEditing(null);
    return ok;
  };

  const describe = (rule: CategoryRule) => {
    const account = rule.plaidAccountId === null ? "" : ` on ${bankAccountLabel(accountById.get(rule.plaidAccountId), portfolio) || "one account"}`;
    return `${FIELD_LABELS[rule.matchField]} contains “${rule.matchText}”${account}`;
  };

  return (
    <Drawer title="Manage categories" onClose={onClose}>
      {KINDS.map((kind) => {
        const list = categories.filter((category) => category.kind === kind);
        return (
          <section key={kind} className="fieldset settings-section">
            <h3>{KIND_LABELS[kind]}</h3>
            {kind === "transfer" && <p className="hint">Card payments and moving money between your own accounts. Never counted as income or spending.</p>}
            <div className="settings-list">
              {list.map((category) => <CategoryRow key={category.id} category={category} context={context} run={run} />)}
              {!list.length && <p className="hint">None yet.</p>}
            </div>
          </section>
        );
      })}

      <form className="inline-form" onSubmit={(event) => void addCategory(event)}>
        <strong>New category</strong>
        <div className="category-row">
          <input className="emoji-input" aria-label="New category emoji" maxLength={8} value={newEmoji} placeholder="🙂" onChange={(event) => setNewEmoji(event.target.value)} />
          <input className="search" aria-label="New category name" placeholder="Name" value={newName} onChange={(event) => setNewName(event.target.value)} />
          <select aria-label="New category kind" value={newKind} onChange={(event) => setNewKind(event.target.value as CategoryKind)}>
            {KINDS.map((kind) => <option key={kind} value={kind}>{KIND_CHOICES[kind]}</option>)}
          </select>
          <button type="submit" className="btn small" disabled={!newName.trim() || busy}>Add</button>
        </div>
      </form>

      <section className="fieldset settings-section">
        <h3>Rules</h3>
        <p className="hint">New transactions that match get the rule&apos;s category. A rule for one account wins over a general one, then the longest text. Categories you set by hand are never changed. After editing a rule, transactions it no longer matches keep the category it gave them.</p>
        <div className="settings-list">
          {rules.map((rule) => {
            const category = byId.get(rule.categoryId);
            if (editing === rule.id) {
              return (
                <RuleForm key={rule.id} title={`Edit rule “${rule.matchText}”`} initial={{ matchText: rule.matchText, matchField: rule.matchField, plaidAccountId: rule.plaidAccountId, categoryId: rule.categoryId, setExcluded: rule.setExcluded }} categories={categories} accounts={accounts} portfolio={portfolio} busy={busy}
                  actions={[{ label: "Save and apply to past", apply: true }, { label: "Save", apply: false }]}
                  onSave={(draft, apply) => saveRule(rule.id, draft, apply)} onCancel={() => setEditing(null)} />
              );
            }
            return (
              <div key={rule.id} className="settings-row">
                <span className="grow">{describe(rule)}<small>→ {categoryLabel(category)}{rule.setExcluded ? " · also excluded from cash flow" : ""}</small></span>
                <button type="button" className="btn small" onClick={() => void run(async () => {
                  const changed = await applyRuleToExisting(context, rule);
                  notify(`${changed} transaction${changed === 1 ? "" : "s"} updated`);
                }, undefined, true)}>Apply to past</button>
                <button type="button" className="btn small" aria-label={`Edit rule ${rule.matchText}`} onClick={() => setEditing(rule.id)}>Edit</button>
                <ConfirmButton label={`Delete rule ${rule.matchText}`} onConfirm={() => void run(() => deleteCategoryRule(context, rule.id), "Rule deleted")} />
              </div>
            );
          })}
          {!rules.length && <p className="hint">No rules yet. Open a transaction and use “Always categorize…”, or add one here.</p>}
        </div>
        <RuleForm title="New rule" initial={EMPTY_RULE} categories={categories} accounts={accounts} portfolio={portfolio} busy={busy}
          actions={[{ label: "Add rule and apply to past", apply: true }]} onSave={(draft, apply) => saveRule(null, draft, apply)} />
      </section>
    </Drawer>
  );
}
