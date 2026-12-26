import Std

namespace EditionWindows

/-- k は取り込みのコミット順で確定した通番。発行時刻は使わない。 -/
abbrev selected (lo hi k : Nat) : Prop := lo < k ∧ k ≤ hi

/-- 隣り合う二つの区間の和集合は元の区間に一致し、共通部分は空。 -/
theorem partition (lo mid hi k : Nat) (left : lo ≤ mid) (right : mid ≤ hi) :
    (selected lo hi k ↔ selected lo mid k ∨ selected mid hi k) ∧
    ¬ (selected lo mid k ∧ selected mid hi k) := by
  unfold selected
  omega

theorem empty (bound k : Nat) : ¬ selected bound bound k := by
  unfold selected
  omega

/-- 取り込まれた通番が境界に一致する場合、前の便だけが対象にする。 -/
theorem atSplit (lo mid hi : Nat) (h : lo < mid) :
    selected lo mid mid ∧ ¬ selected mid hi mid := by
  unfold selected
  omega

/-- 0 から 32 までの順序付き境界と候補通番を総当たりする。 -/
def checkWindows : IO Unit := do
  let limit := 33
  let mut tested := 0
  let mut overlap := 0
  let mut gap := 0
  for lo in [:limit] do
    for mid in [lo:limit] do
      for hi in [mid:limit] do
        for k in [:limit] do
          let expected := if selected lo hi k then 1 else 0
          let first := if selected lo mid k then 1 else 0
          let second := if selected mid hi k then 1 else 0
          if first + second != expected then
            throw <| IO.userError s!"failed: lo={lo}, mid={mid}, hi={hi}, k={k}"
          tested := tested + 1
          -- 条件を一箇所だけ壊して、同じ検査で二重掲載と欠落を検出できるか確認。
          let wrongSecond := if mid ≤ k ∧ k ≤ hi then 1 else 0
          let wrongFirst := if lo < k ∧ k < mid then 1 else 0
          if first + wrongSecond > expected then overlap := overlap + 1
          if wrongFirst + second < expected then gap := gap + 1
  if tested != 215985 || overlap == 0 || gap == 0 then
    throw <| IO.userError "incomplete checks"
  IO.println s!"PASS cases={tested} closedLeftFailures={overlap} openRightFailures={gap}"

end EditionWindows

def main : IO Unit := EditionWindows.checkWindows
