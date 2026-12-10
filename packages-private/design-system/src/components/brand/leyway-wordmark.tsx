/**
 * The Leyway wordmark: "leyway" set in Outfit Medium and outlined, spaced as Outfit sets it but
 * for three pairs evened out by the white between them: "le" opened 12 units, "yw" opened 17 so
 * the arms that met at the x-height clear each other by 10, and "ay" closed 15. It takes the
 * surrounding text color; `className` sets its height. Its box reaches down to the
 * descenders of the "y"s (200 units below the baseline), so it is drawn lower by the share of its
 * height that centers the "l" (720 of 920 units, from the top) where the box's center is: centered
 * in a row, the letters sit centered, and the descenders hang below.
 * Decorative: the links around it carry the name.
 */
export function LeywayWordmark({ className }: { className: string }) {
  return (
    <svg
      viewBox="61 -720 3041 920"
      aria-hidden="true"
      className={`block shrink-0 translate-y-[10.9%] ${className}`}
    >
      <g transform="scale(1,-1)" fill="currentColor">
        <path d="M61 0V720H171V0Z" />
        <path d="M528 -10Q456 -10 398.5 22.5 341 55 307.5 112 274 169 274 240 274 311 307 367.5 340 424 396.5 457 453 490 522 490 589 490 640.5 459 692 428 721.5 374 751 320 751 251 751 239 749.5 226.5 748 214 745 199H351V289H688L647 253Q645 297 630 327 615 357 587.5 373 560 389 520 389 478 389 447 371 416 353 399 320.5 382 288 382 243 382 198 400 164 418 130 451 111.5 484 93 527 93 564 93 595.5 106 627 119 649 144L719 73Q684 32 634 11 584 -10 528 -10Z" />
        <path d="M986 -5L781 480H902L1042 124H1007L1155 480H1277L1054 -5ZM843 -200L992 107 1054 -5 965 -200Z" />
        <path d="M1478 0L1285 480H1399L1529 131 1495 130 1622 480H1686L1813 130 1779 131 1909 480H2023L1830 0H1766L1636 332H1672L1542 0Z" />
        <path d="M2281 -10Q2216 -10 2163.5 23 2111 56 2080.5 112.5 2050 169 2050 239 2050 310 2080.5 366.5 2111 423 2163.5 456.5 2216 490 2281 490 2336 490 2378.5 466.5 2421 443 2446 402 2471 361 2471 309V171Q2471 119 2446.5 78 2422 37 2379 13.5 2336 -10 2281 -10ZM2299 94Q2360 94 2397.5 135 2435 176 2435 240 2435 283 2418 316 2401 349 2370.5 367.5 2340 386 2299 386 2259 386 2228.5 367.5 2198 349 2180.5 316 2163 283 2163 240 2163 197 2180.5 164 2198 131 2228.5 112.5 2259 94 2299 94ZM2428 0V129L2447 246 2428 362V480H2538V0Z" />
        <path d="M2800 -5L2595 480H2716L2856 124H2821L2969 480H3091L2868 -5ZM2657 -200L2806 107 2868 -5 2779 -200Z" />
      </g>
    </svg>
  );
}
