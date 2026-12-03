function halfDistance(minimum, value) {
  const distance = value - minimum;
  return Number.isFinite(distance) ? distance / 2 : value / 2 - minimum / 2;
}

export function projectCoordinates({ target, afk, huts }) {
  const points = [
    { label: "Target", kind: "target", coordinates: target },
    { label: "Candidate AFK", kind: "afk", coordinates: afk },
    ...huts.map((coordinates, index) => ({ label: "Hut " + (index + 1), kind: "hut", coordinates })),
  ];
  const xs = points.map(({ coordinates }) => coordinates[0]);
  const zs = points.map(({ coordinates }) => coordinates[1]);
  const minX = Math.min(...xs);
  const minZ = Math.min(...zs);
  const halfWidth = halfDistance(minX, Math.max(...xs));
  const halfHeight = halfDistance(minZ, Math.max(...zs));
  const halfSpan = Math.max(halfWidth, halfHeight, 4);

  // The common scale leaves 8% padding around the widest extent.
  const project = (value, minimum, extent) =>
    50 + 84 * (halfDistance(minimum, value) / halfSpan - extent / halfSpan / 2);

  const scaleLimit = halfSpan / 2;
  const scaleUnit = 10 ** Math.floor(Math.log10(scaleLimit));
  const scaleBlocks = (scaleLimit / scaleUnit >= 5 ? 5 : scaleLimit / scaleUnit >= 2 ? 2 : 1) * scaleUnit;

  return {
    points: points.map(({ label, kind, coordinates: [x, z] }) => ({
      label,
      kind,
      x,
      z,
      left: project(x, minX, halfWidth),
      top: project(z, minZ, halfHeight),
    })),
    scaleBlocks,
    scalePercent: 42 * (scaleBlocks / halfSpan),
  };
}

export function renderCoordinatePlot(mount, coordinates) {
  const { points, scaleBlocks, scalePercent } = projectCoordinates(coordinates);
  const doc = mount.ownerDocument;
  const field = doc.createElement("div");
  field.className = "plot-field";
  field.style.setProperty("--scale-size", scalePercent + "%");

  const direction = doc.createElement("p");
  direction.className = "plot-direction";
  direction.textContent = "−Z ↑  ·  +X →";

  const grid = doc.createElement("div");
  grid.className = "plot-grid";
  grid.setAttribute("aria-hidden", "true");

  const scale = doc.createElement("p");
  scale.className = "plot-scale";
  scale.textContent = scaleBlocks + " blocks";
  field.append(direction, grid, scale);

  const legend = doc.createElement("ul");
  legend.className = "plot-coordinates";
  legend.setAttribute("role", "list");
  legend.setAttribute("aria-label", "Exact coordinates");

  for (const point of points) {
    const marker = doc.createElement("span");
    marker.className = "plot-marker plot-marker--" + point.kind;
    marker.style.left = point.left + "%";
    marker.style.top = point.top + "%";
    grid.append(marker);

    const item = doc.createElement("li");
    const symbol = doc.createElement("span");
    symbol.className = marker.className;
    symbol.setAttribute("aria-hidden", "true");
    const name = doc.createElement("strong");
    name.textContent = point.label;
    const value = doc.createElement("code");
    value.textContent = "X " + point.x + ", Z " + point.z;
    item.append(symbol, name, " ", value);
    legend.append(item);
  }

  mount.replaceChildren(field, legend);
}
