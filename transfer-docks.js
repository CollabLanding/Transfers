(() => {
  const range = (count, start = 1) => Array.from({length: count}, (_, index) => start + index);
  const wallLabels = {56: "Wall 3", 57: "Wall 2", 58: "Wall 1"};
  const dockNumbers = {
    "sunnyvale 100": range(31),
    "sunnyvale 200": [...range(35), 56, 57, 58, ...range(20, 36)],
    "sunnyvale 300": range(5)
  };
  const otherDockNumbers = range(54);
  const site = location => String(location || "").trim().toLowerCase();
  const options = location => {
    const key = site(location);
    return key && !key.startsWith("__") ? (dockNumbers[key] || otherDockNumbers) : [];
  };
  const wall = (location, number) => site(location) === "sunnyvale 200" ? wallLabels[number] : undefined;
  const label = (location, number) => wall(location, number) || String(number);
  const describe = (location, number) => wall(location, number) || "Dock " + number;
  window.TransferDocks = {options, label, describe};
})();
