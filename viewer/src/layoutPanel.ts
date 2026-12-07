/** Wide-layout control column collapse (T98). Does not affect course load or sampling. */
export function togglePanelCollapsed(collapsed: boolean): boolean {
  return !collapsed;
}

export function appLayoutClassName(collapsed: boolean): string {
  return collapsed ? "app app--panel-collapsed" : "app";
}

export function panelAsideClassName(collapsed: boolean): string {
  return collapsed ? "panel panel--collapsed" : "panel";
}