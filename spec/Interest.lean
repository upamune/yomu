import Std
import Lean.Data.Json

namespace Yomu

/-- モデルから整数化済みの点数を受け取る。 -/
abbrev Score := Fin 101

inductive Mark where
  | plain
  | highlight
  | star
  deriving Repr, DecidableEq, BEq

/-- none は自動に戻す。some .plain はその記事の印を消して固定する。 -/
abbrev Override := Option Mark

def automatic (score : Score) : Mark :=
  if score.val ≥ 80 then .star
  else if score.val ≥ 55 then .highlight
  else .plain

def resolve (score : Score) (enabled : Bool) (manual : Override) : Mark :=
  match manual with
  | some mark => mark
  | none => if enabled then automatic score else .plain

theorem manualWins (s : Score) (enabled : Bool) (mark : Mark) :
    resolve s enabled (some mark) = mark := by
  rfl

theorem manualStable (s t : Score) (before after : Bool) (mark : Mark) :
    resolve s before (some mark) = resolve t after (some mark) := by
  rfl

theorem disabled (s : Score) : resolve s false none = .plain := by
  rfl

theorem exclusive (s : Score) (enabled : Bool) (m : Override) :
    ¬ (resolve s enabled m = .star ∧ resolve s enabled m = .highlight) := by
  rintro ⟨h, k⟩
  rw [h] at k
  contradiction

def rank : Mark → Nat
  | .plain => 0
  | .highlight => 1
  | .star => 2

/-- 有効設定と手動指定が等しい限り、点数の上昇で印は弱くならない。 -/
theorem monotone (s t : Score) (enabled : Bool) (m : Override) (h : s.val ≤ t.val) :
    rank (resolve s enabled m) ≤ rank (resolve t enabled m) := by
  cases m with
  | some _ => exact Nat.le_refl _
  | none =>
    cases enabled with
    | false => exact Nat.le_refl _
    | true =>
      simp only [resolve, if_true, automatic]
      repeat' split
      all_goals simp only [rank]
      all_goals omega

/-- 判定器と独立に、各区間の上端を使って期待値を定義する。 -/
def oracle (n : Nat) (enabled : Bool) (manual : Override) : Mark :=
  let band := if n ≤ 54 then Mark.plain else if n ≤ 79 then Mark.highlight else Mark.star
  manual.getD (if enabled then band else Mark.plain)

def code : Mark → String
  | .star => "star"
  | .highlight => "highlight"
  | .plain => "off"

def checks : IO Unit := do
  let mut vectors := #[]
  let mut tested := 0
  let mut lateBoundary := 0
  let mut lostManual := 0
  let overrides : List Override := [none, some .plain, some .highlight, some .star]
  for n in [:101] do
    if h : n < 101 then
      let score : Score := ⟨n,h⟩
      for enabled in [false, true] do
        for manual in overrides do
          let expected := oracle score.val enabled manual
          let actual := resolve score enabled manual
          vectors := vectors.push (Lean.toJson (n,enabled,(manual.map code).getD "inherit",code actual))
          if expected != actual then
            throw <| IO.userError s!"n={score.val}, enabled={enabled}, manual={repr manual}"
          tested := tested + 1
          -- 変異 1: 両方の下限で等号を落とす。
          let late := if score.val > 80 then Mark.star
                      else if score.val > 55 then Mark.highlight else Mark.plain
          let shifted := manual.getD (if enabled then late else Mark.plain)
          if shifted != expected then lateBoundary := lateBoundary + 1
          -- 変異 2: 自動設定をオフにすると手動の印まで失う。
          let lost := if enabled then actual else Mark.plain
          if lost != expected then lostManual := lostManual + 1
  if tested != 808 || lateBoundary != 2 || lostManual != 202 then
    throw <| IO.userError "unexpected coverage or undetected mutation"
  if let some file ← IO.getEnv "YOMU_VECTORS" then
    IO.FS.writeFile file (Lean.toJson vectors).compress
  IO.println s!"PASS cases={tested} lateBoundaryFailures={lateBoundary} lostManualFailures={lostManual}"

end Yomu

def main : IO Unit := Yomu.checks
