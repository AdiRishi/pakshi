/** Each is there if the stylesheet has its name. */
export interface SiteLook {
  /** Colours are as in "#1d4ed8". */
  readonly background?: string;
  readonly foreground?: string;
  readonly muted?: string;
  readonly mutedForeground?: string;
  readonly primary?: string;
  readonly primaryForeground?: string;
  readonly border?: string;
  /** Such as "8px". */
  readonly radius?: string;
  /** Names as CSS has them. */
  readonly font?: string;
  readonly headingFont?: string;
}
