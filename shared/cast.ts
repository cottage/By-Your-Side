export const LEAD_COLOR = "#2d4a86";

const LEAD_NAME = "By Your Side";

interface Person {
  key: "kim" | "mike" | "lalo" | "gus" | "kima" | "omar" | "bunk" | "lester";
  name: string;
  color: string;
}

const CAST: readonly Person[] = [
  {
    key: "kim",
    name: "Kim",
    color: "#000000",
  },
  {
    key: "mike",
    name: "Mike",
    color: "#9a6737",
  },
  {
    key: "lalo",
    name: "Lalo",
    color: "#ff6a00",
  },
  {
    key: "gus",
    name: "Gus",
    color: "#000000",
  },
  {
    key: "kima",
    name: "Kima",
    color: "#ff3347",
  },
  {
    key: "omar",
    name: "Omar",
    color: "#8656f6",
  },
  {
    key: "bunk",
    name: "Bunk",
    color: "#9a6737",
  },
  {
    key: "lester",
    name: "Lester",
    color: "#ff9800",
  },
];

function hash(id: string): number {
  let h = 0;

  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;

  return h;
}

function isLeadId(id: string | undefined | null): boolean {
  return !id || id === "main";
}

export function personFor(id: string): Person | null {
  if (isLeadId(id)) return null;
  const key = /-cast-([a-z]+)-[a-f0-9]{8}$/.exec(id)?.[1];
  const person = CAST.find((p) => p.key === key) ?? CAST[hash(id) % CAST.length];

  return person ?? CAST[0] ?? null;
}

export function displayColor(id: string): string {
  return personFor(id)?.color ?? LEAD_COLOR;
}

export function displayNameFor(id: string): string {
  return personFor(id)?.name ?? LEAD_NAME;
}

