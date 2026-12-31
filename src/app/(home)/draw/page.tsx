import type { Metadata } from "next";
import { Suspense } from "react";
import { DrawHousePage } from "@/home/draw/DrawHouse";

export const metadata: Metadata = { title: "Draw your house" };

export default function DrawRoute() {
  // An outline to start from comes in the query string, which is only known in the browser.
  return (
    <Suspense fallback={<div className="draw-page" aria-busy="true" />}>
      <DrawHousePage />
    </Suspense>
  );
}
