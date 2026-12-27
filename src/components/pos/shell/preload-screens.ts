/** Downloads the other POS screens; same specifiers as the route files, so chunks are shared. */
export function preloadPosScreens(): Promise<unknown> {
  return Promise.all([
    import('~/components/pos/shell/PosShellLayout'),
    import('~/components/pos/sell/SellScreen'),
    import('~/components/pos/pay/PayRouteScreen'),
    import('~/components/pos/done/DoneRouteScreen'),
    import('~/components/pos/fnb/TablesScreen'),
    import('~/components/pos/fnb/BillsListScreen'),
    import('~/components/pos/fnb/BillDetailScreen'),
    import('~/components/pos/fnb/SplitScreen'),
    import('~/components/pos/fnb/MergeScreen'),
    import('~/components/pos/history/HistoryListScreen'),
    import('~/components/pos/history/SaleDetailScreen'),
    import('~/components/pos/returns/ReturnScreen'),
    import('~/components/pos/shift/ShiftOverviewScreen'),
    import('~/components/pos/shift/OpenShiftScreen'),
    import('~/components/pos/shift/CloseShiftScreen'),
    import('~/components/pos/cash/CashMovementScreen'),
    import('~/components/pos/more/MoreScreen'),
    import('~/components/pos/settings/SettingsScreen'),
    import('~/components/pos/sync/QueueScreen'),
    import('~/components/pos/login/LoginRouteScreen'),
  ])
}
