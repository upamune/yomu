export default function FixtureSwitch() {
  const current = new URLSearchParams(location.search).get("data");
  const choices = {
    demo: "Demo data",
    worst: "Worst case",
    empty: "Empty",
    one: "One",
    huge: "1,000",
  };
  return (
    <div className="test-switch">
      {Object.entries(choices).map(([key, label]) => (
        <a
          href={`/?data=${key}`}
          key={key}
          aria-current={key === current ? "page" : undefined}
        >
          {label}
        </a>
      ))}
    </div>
  );
}
