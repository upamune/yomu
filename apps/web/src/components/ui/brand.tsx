import mark from "../../mark.svg?inline";

export function Brand() {
  return (
    <div className="identity" role="img" aria-label="yomu">
      <img alt="" src={mark} />
      <span aria-hidden="true" />
    </div>
  );
}
