import Lean

open Lean

structure ModuleRow where
  file : String
  inside : Bool
  deps : Array Nat
deriving FromJson

def ModuleRow.shared (n : ModuleRow) := n.file.startsWith "shared/"

def ModuleRow.host (n : ModuleRow) :=
  (n.file.startsWith "agent/" || n.file.startsWith "extension/") &&
  n.file != "extension/src/vendor/openui/engine/absent.mjs"

abbrev Graph := Array ModuleRow

def localOK (g : Graph) (n : ModuleRow) : Bool :=
  (!n.shared || n.inside) && (!n.inside || (!n.host && n.deps.all (fun j => g[j]?.any (·.inside))))

def closed (g : Graph) := g.all (localOK g)

inductive FromShared (g : Graph) : ModuleRow → Prop
  | root {n} : n ∈ g → n.shared = true → FromShared g n
  | step {a b j} : FromShared g a → j ∈ a.deps → g[j]? = some b → FromShared g b

theorem sharedPathAvoidsHost {g : Graph} (cert : closed g = true) {n} (p : FromShared g n) :
    n ∈ g ∧ n.inside = true ∧ n.host = false := by
  have allRows := Array.all_eq_true_iff_forall_mem.mp cert
  induction p with
  | root member hshared =>
    have h := allRows _ member
    simp only [localOK, hshared, Bool.not_true, Bool.false_or, Bool.and_eq_true] at h
    refine ⟨member, h.1, ?_⟩
    have noHost := h.2
    simp [h.1] at noHost
    exact noHost.1
  | @step a b j prev edge lookup ih =>
    have h := allRows a ih.1
    simp only [localOK, ih.2.1, Bool.or_true, Bool.true_and, Bool.not_true,
      Bool.false_or, Bool.and_eq_true, Bool.not_eq_true'] at h
    have target := Array.all_eq_true_iff_forall_mem.mp h.2 j edge
    simp [lookup] at target
    have member : b ∈ g := Array.mem_of_getElem? lookup
    have hb := allRows b member
    simp [localOK, target] at hb
    exact ⟨member, target, hb.1⟩

def decodeGraph (source : String) : Except String Graph := Json.parse source >>= fromJson?

def checkSource (source : String) : Bool := (decodeGraph source).toOption.any closed

theorem noHostInCertificate {source : String} {g : Graph} (ok : checkSource source = true)
    (decoded : decodeGraph source = .ok g) {n} (path : FromShared g n) : n.host = false := by
  have cert : closed g = true := by simpa [checkSource, decoded, Except.toOption] using ok
  exact (sharedPathAvoidsHost cert path).2.2
