import type { Component } from "vue";

export interface ShellSection {
  id: string; label: string; icon: Component; count?: number;
  /** Heading it sits under in the side menu. Sections that share one go together. */
  group?: string;
  /** Short name for the bar at the bottom of a phone. Without it the section is only in the menu. */
  tab?: string;
}
/** A place the search can open: a section, or `section/element` to land on one part of it. */
export interface ShellDestination { to: string; label: string; icon: Component; place?: string; words?: string }
