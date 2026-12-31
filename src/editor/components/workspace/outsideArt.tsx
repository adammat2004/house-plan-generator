import type { ReactNode } from "react";
import type { AddKind } from "./placing";

/** A small house with one thing on it picked out: what each choice in Outside's Add panel puts on yours. */

const House = ({ low = false }: { low?: boolean }) => (
  <g className="art-house">
    <path d={low ? "M18 40V24h28v16z" : "M18 40V20h28v20z"} />
    <path className="art-roof" d={low ? "M14 24 32 12l18 12z" : "M14 20 32 8l18 12z"} />
  </g>
);

const ART: Record<AddKind, ReactNode> = {
  extension: (
    <>
      <House />
      <path className="art-new" d="M46 27h13v13H46z" />
    </>
  ),
  window: (
    <>
      <House />
      <path className="art-new" d="M26 25h12v9H26z" />
      <path className="art-line" d="M32 25v9" />
    </>
  ),
  door: (
    <>
      <House />
      <path className="art-new" d="M28 27h8v13h-8z" />
    </>
  ),
  porch: (
    <>
      <House />
      <path className="art-house" d="M29 31h6v9h-6z" />
      <path className="art-new" d="m22 31 10-6 10 6zM24 31h2v9h-2zM38 31h2v9h-2z" />
    </>
  ),
  chimney: (
    <>
      <path className="art-new" d="M39 4h6v18h-6z" />
      <House />
    </>
  ),
  dormer: (
    <>
      <House low />
      <path className="art-new" d="M27 22v-5l5-4 5 4v5z" />
    </>
  ),
  solar: (
    <>
      <House low />
      <path className="art-new" d="m24 13-6 9h9l5-9zM34 13l5 9h9l-6-9z" />
      <path className="art-line" d="M21 17.5h22" />
    </>
  ),
  rooflight: (
    <>
      <House low />
      <path className="art-new" d="m27 14-4 8h12l2-8z" />
    </>
  ),
  glass_doors: (
    <>
      <House />
      <path className="art-new" d="M22 24h20v16H22z" />
      <path className="art-line" d="M28.7 24v16M35.3 24v16" />
    </>
  ),
  glass_wall: (
    <>
      <House />
      <path className="art-new" d="M20 21h24v19H20z" />
      <path className="art-line" d="M26 21v19M32 21v19M38 21v19" />
    </>
  ),
  balcony: (
    <>
      <House />
      <path className="art-house" d="M28 21h8v7h-8z" />
      <path className="art-new" d="M23 28h18v2H23zM23 24h1.5v4H23zM39.5 24H41v4h-1.5zM27 25h1.2v3H27zM31.4 25h1.2v3h-1.2zM35.8 25H37v3h-1.2z" />
    </>
  ),
  patio: (
    <>
      <House low />
      <path className="art-new" d="M10 40h44l5 6H5z" />
    </>
  ),
  driveway: (
    <>
      <House low />
      <path className="art-new" d="M35 40h9l8 7H36z" />
    </>
  ),
  garage: (
    <>
      <path className="art-house" d="M6 40V23h22v17z" />
      <path className="art-house art-roof" d="m3 23 14-10 14 10z" />
      <path className="art-new" d="M37 40V27h22v13zM35 27l13-6 13 6z" />
      <path className="art-line" d="M42 32h12M42 36h12" />
    </>
  ),
  pool: (
    <>
      <path className="art-house" d="M12 20h40l8 22H4z" />
      <path className="art-new" d="M17 24h30l5 14H12z" />
      <path className="art-line" d="M20 30q3-2 6 0t6 0 6 0 6 0M18 34q3-2 6 0t6 0 6 0 6 0" />
    </>
  ),
  hot_tub: (
    <>
      <path className="art-house" d="M12 26v10c0 9 40 9 40 0V26z" />
      <path className="art-new" d="M12 26a20 7 0 1 0 40 0 20 7 0 1 0-40 0z" />
      <path className="art-stroke" d="M24 14q3-3 0-6M32 14q3-3 0-6M40 14q3-3 0-6" />
    </>
  ),
  garden_room: (
    <>
      <path className="art-house" d="M10 20h44v20H10z" />
      <path className="art-new" d="M14 23h22v17H14z" />
      <path className="art-line" d="M21 23v17M29 23v17" />
      <path className="art-house art-roof" d="M6 15h52v5H6z" />
    </>
  ),
  pergola: <path className="art-new" d="M8 16h48v4H8zM13 20h4v20h-4zM47 20h4v20h-4zM14 11h3v5h-3zM22 11h3v5h-3zM30 11h3v5h-3zM38 11h3v5h-3zM46 11h3v5h-3z" />,
  carport: (
    <>
      <path className="art-new" d="M6 14h52v5H6zM10 19h3v22h-3zM51 19h3v22h-3z" />
      <path className="art-house" d="M19 34l3-7h20l3 7v5H19z" />
      <path className="art-house art-roof" d="M22 39h5v3h-5zM37 39h5v3h-5z" />
    </>
  ),
  outdoor_kitchen: (
    <>
      <path className="art-house" d="M6 26h52v15H6z" />
      <path className="art-house art-roof" d="M4 23h56v3H4z" />
      <path className="art-new" d="M33 23c0-11 18-11 18 0zM34 29h16v9H34z" />
      <path className="art-stroke" d="M13 23v-6q0-4 4-4" />
    </>
  ),
  fire_pit: (
    <>
      <path className="art-new" d="M32 6c2 7 9 9 9 17a9 9 0 0 1-18 0c0-4 2-6 4-8 1 3 2 4 3 4 2-3 1-8 2-13z" />
      <path className="art-house" d="M14 31h36l-6 10H20z" />
    </>
  ),
  fountain: (
    <>
      <path className="art-house" d="M8 36h48v6H8zM22 25h20l-6 5h-8zM30 30h4v6h-4z" />
      <path className="art-new" d="M31 8h2v17h-2zM31 9q-9 2-10 14h2q1-9 9-12 8 3 9 12h2Q42 11 33 9z" />
    </>
  ),
  court: (
    <>
      <path className="art-new" d="M14 14h36l10 28H4z" />
      <path className="art-line" d="M19 18h26l7 20H12zM10 28h44M32 18v20" />
    </>
  ),
  tree: (
    <>
      <path className="art-house art-roof" d="M30 28h4v14h-4z" />
      <path className="art-new" d="M32 4a10 10 0 0 1 10 9 9 9 0 0 1-3 18H25a9 9 0 0 1-3-18A10 10 0 0 1 32 4z" />
    </>
  ),
  flower_bed: (
    <>
      <path className="art-stroke" d="M16 36V22M32 36V16M48 36V22" />
      <path className="art-new" d="M16 12a5 5 0 1 1 0 10 5 5 0 0 1 0-10zM32 6a5 5 0 1 1 0 10 5 5 0 0 1 0-10zM48 12a5 5 0 1 1 0 10 5 5 0 0 1 0-10z" />
      <path className="art-house" d="M6 34h52v8H6z" />
    </>
  ),
  garden_wall: (
    <>
      <path className="art-new" d="M5 18h54v23H5z" />
      <path className="art-line" d="M5 26h54M5 33.5h54M18 18v8M36 18v8M52 18v8M10 26v7.5M27 26v7.5M44 26v7.5M18 33.5V41M36 33.5V41M52 33.5V41" />
    </>
  ),
  gates: (
    <>
      <path className="art-house" d="M4 12h8v29H4zM52 12h8v29h-8z" />
      <path className="art-new" d="M13 22q18-2 18-8h2q0 6 18 8v17h-2V24H45v15h-2V23H39v16h-2V21H33v18h-2V21H27v18h-2V23H21v16h-2V24H15v15h-2zM13 36h38v2H13z" />
    </>
  ),
};

export const OutsideArt = ({ kind }: { kind: AddKind }) => (
  <svg viewBox="0 0 64 48" className="outside-art" aria-hidden>
    {ART[kind]}
  </svg>
);
