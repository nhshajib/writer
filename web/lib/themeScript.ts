/** Where the Light / Dark / Automatic choice is kept in the browser. */
export const THEME_KEY = "typewit.theme";

/** Browser-bar colours that match the page in each theme. */
export const THEME_COLORS = { light: "#fbf9f5", dark: "#0f1620" } as const;

/**
 * Runs in <head> before the page paints. Light is the default; "dark" forces dark and
 * "system" follows the device. Also adds the browser-bar colour meta tag; it is created here,
 * outside React, so page changes never render a second copy.
 */
export const THEME_SCRIPT =
  `try{var t=localStorage.getItem("${THEME_KEY}"),r=document.documentElement;if(t==="system"){delete r.dataset.theme;t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}else{t=t==="dark"?"dark":"light";r.dataset.theme=t}var m=document.getElementById("tw-theme-color");if(!m){m=document.createElement("meta");m.name="theme-color";m.id="tw-theme-color";document.head.appendChild(m)}m.content=t==="dark"?"${THEME_COLORS.dark}":"${THEME_COLORS.light}";var d=JSON.parse(localStorage.getItem("typewit.display")||"{}");if(d.text==="large"||d.text==="xl")r.dataset.text=d.text;if(d.contrast==="more")r.dataset.contrast="more";if(d.motion==="reduce")r.dataset.motion="reduce"}catch(e){}`;
