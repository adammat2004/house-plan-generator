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
};

export const OutsideArt = ({ kind }: { kind: AddKind }) => (
  <svg viewBox="0 0 64 48" className="outside-art" aria-hidden>
    {ART[kind]}
  </svg>
);
