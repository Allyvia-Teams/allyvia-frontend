// views/inventory/StyleCatalog.tsx
//
// The style-level catalogue: one row per style, expandable into its variant
// matrix, and a variant panel showing where that variant's stock actually is.
//
// This is the one door at /inventory. It absorbed the old flat item table
// (views/inventory/index.tsx, deleted in size-scales Session C): the stats strip,
// CSV import, CSV/PDF export of the current filtered view, the item detail and
// metadata-edit modals, and the global search's ?itemId= deep link. What it
// deliberately did NOT absorb is direct quantity editing — InventoryModal opens
// metadataOnly here, because stock changes must be ledger movements
// (StockAdjustDialog), not silent overwrites of quantity_on_hand.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Collapse,
  Divider,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Tooltip,
  Typography
} from '@mui/material';
import { IconChevronDown, IconChevronRight, IconDownload, IconFileTypeCsv, IconPlus, IconRefresh } from '@tabler/icons-react';

import MainCard from 'ui-component/cards/MainCard';
import { InventoryCSVImportModal, InventoryDetailsModal, InventoryModal, InventoryStats } from 'ui-component/inventory';

import { useDispatch, useSelector } from 'store';
import { fetchInventorySummary } from 'store/slices/inventory';
import { getItemDetails } from 'api/inventory.api';
import {
  ItemStockResponse,
  Location,
  Product,
  ProductVariant,
  getItemStock,
  listLocations,
  listProductsPage
} from 'api/inventoryStock.api';
import {
  STYLES_DEFAULT_PAGE_SIZE,
  STYLES_MAX_PAGE_SIZE,
  STYLES_PAGE_SIZE_OPTIONS,
  fetchPagesInSequence,
  pageRangeLabel
} from 'api/inventoryPaging';
import type { InventoryItem } from 'types/inventory';
import { downloadInventoryTableCsv } from 'utils/reports/inventory/exportInventoryCsv';
import { downloadInventoryPdf } from 'utils/reports/inventory/inventoryPdfReport';
import { loadLogoAsDataUrl } from 'utils/reports/ReportUtils';
import { downloadCSV } from 'utils/csvDownload';
import logoUrl from 'assets/images/allyvia_logo.svg';

import MovementHistory from './MovementHistory';
import EditStyleDialog from './EditStyleDialog';
import NewStyleDialog from './NewStyleDialog';
import StockAdjustDialog from './StockAdjustDialog';
import StockLevelChips from './StockLevelChips';
import StockoutStrip from './StockoutStrip';
import StyleMatrixGrid from './StyleMatrixGrid';
import { CATALOGUE_EXPORT_HEADERS, buildCataloguePdfData, filterStyles, flattenStylesToExportRows } from './catalogueExport';
import { describeAvailability, formatQuantity } from './stockFormat';
import { withoutParam } from './tabs';

export default function StyleCatalog() {
  const dispatch = useDispatch();
  const [searchParams, setSearchParams] = useSearchParams();
  const { currentRole } = useSelector((state) => state.auth);
  const uploadStatus = useSelector((state) => state.inventory.uploadStatus);

  // ONE page of styles, searched on the server (GET /inventory/products/ with
  // page/page_size, backend #319). It used to load every style in one
  // response, which took 28 s for Foxfire's ~2,000 and timed out.
  const [products, setProducts] = useState<Product[]>([]);
  const [totalStyles, setTotalStyles] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(STYLES_DEFAULT_PAGE_SIZE);
  const [locations, setLocations] = useState<Location[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The workspace header's scan field lands here as ?q=; it seeds the search once.
  const [search, setSearch] = useState(() => (searchParams.get('q') ?? '').trim());
  // What the server is asked for: the search box after a pause in typing.
  const [query, setQuery] = useState(search.trim());
  const [exportProgress, setExportProgress] = useState<string | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const loadAbortRef = useRef<AbortController | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [detailStyle, setDetailStyle] = useState<Product | null>(null);

  const [selected, setSelected] = useState<ProductVariant | null>(null);
  const [stock, setStock] = useState<ItemStockResponse | null>(null);
  const [stockLoading, setStockLoading] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  // Bumped after an adjustment so both the stock panel and the ledger refetch.
  const [refreshKey, setRefreshKey] = useState(0);

  // Absorbed from the flat table: import, export, item detail/edit.
  const [importOpen, setImportOpen] = useState(false);
  const [exportAnchorEl, setExportAnchorEl] = useState<null | HTMLElement>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [modalItem, setModalItem] = useState<InventoryItem | null>(null);
  const [itemError, setItemError] = useState<string | null>(null);

  // Search goes to the server after a pause in typing, from page 1.
  useEffect(() => {
    const next = search.trim();
    if (next === query) return undefined;
    const timer = setTimeout(() => {
      setQuery(next);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search, query]);

  const load = useCallback(async () => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    setLoading(true);
    try {
      const response = await listProductsPage({ page, pageSize, search: query || undefined }, controller.signal);
      if (controller.signal.aborted) return;
      setProducts(response.items);
      setTotalStyles(response.pagination.total_items);
      // Asking past the end (the search narrowed, a style was deleted) gets the
      // server's last page; follow it rather than show an empty table.
      if (response.pagination.current_page !== page && response.items.length > 0) setPage(response.pagination.current_page);
      setError(null);
    } catch {
      if (controller.signal.aborted) return;
      setError('Could not load the style catalogue.');
    } finally {
      if (loadAbortRef.current === controller) setLoading(false);
    }
  }, [page, pageSize, query]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    listLocations()
      .then((rows) => {
        if (!cancelled) setLocations(rows);
      })
      .catch(() => {
        // The ledger and adjust dialog fall back to the company default.
      });
    return () => {
      cancelled = true;
      loadAbortRef.current?.abort();
      exportAbortRef.current?.abort();
    };
  }, []);

  // The stats strip needs only the summary: its tiles come from the server's
  // totals. This page used to start the whole-catalogue item walk too, which
  // fired every page of GET /inventory/ alongside the style list.
  const refreshStats = useCallback(() => {
    dispatch(fetchInventorySummary() as any);
  }, [dispatch]);

  useEffect(() => {
    refreshStats();
  }, [refreshStats]);

  // A finished CSV import changes both the catalogue and the stats.
  useEffect(() => {
    if (importOpen && uploadStatus === 'success') {
      load();
      refreshStats();
    }
  }, [importOpen, uploadStatus, load, refreshStats]);

  // Global search deep link (?itemId=…, built in types/globalSearch.ts) —
  // absorbed from the flat table so search results keep landing somewhere.
  const processedItemDeepLinkRef = useRef<string | null>(null);
  const itemIdParam = searchParams.get('itemId');

  useEffect(() => {
    if (!itemIdParam || !currentRole?.company_id || processedItemDeepLinkRef.current === itemIdParam) {
      return;
    }

    let cancelled = false;

    const openInventoryRecord = async () => {
      try {
        const item = await getItemDetails(itemIdParam, currentRole.company_id);
        if (!cancelled) {
          setModalItem(item);
          setDetailsOpen(true);
        }
      } catch {
        // Item gone or inaccessible: clear the param and move on silently.
      } finally {
        if (!cancelled) {
          processedItemDeepLinkRef.current = itemIdParam;
          setSearchParams((prev) => withoutParam(prev, 'itemId'), { replace: true });
        }
      }
    };

    void openInventoryRecord();

    return () => {
      cancelled = true;
    };
  }, [currentRole?.company_id, itemIdParam, setSearchParams]);

  const loadStock = useCallback(async (variant: ProductVariant) => {
    setStockLoading(true);
    try {
      setStock(await getItemStock(variant.inventory_item_id));
    } catch {
      setStock(null);
    } finally {
      setStockLoading(false);
    }
  }, []);

  const selectVariant = (variant: ProductVariant) => {
    setSelected(variant);
    setStock(null);
    setItemError(null);
    loadStock(variant);
  };

  useEffect(() => {
    if (selected && refreshKey > 0) loadStock(selected);
    // refreshKey is the signal; selected is stable while a panel is open.
  }, [refreshKey, selected, loadStock]);

  // ---------------------------------------------------------------------------
  // Export: the catalogue's CURRENT FILTERED VIEW (every page of it), flattened
  // to variants. Pages are fetched one after another, only when asked for.
  // filterStyles mirrors the server's search fields; re-applying it keeps the
  // export to exactly what the server matched for the search shown.
  // ---------------------------------------------------------------------------
  const loadAllMatchingStyles = async (): Promise<Product[] | null> => {
    exportAbortRef.current?.abort();
    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExportProgress('Preparing export…');
    try {
      const all = await fetchPagesInSequence({
        fetchPage: (n) => listProductsPage({ page: n, pageSize: STYLES_MAX_PAGE_SIZE, search: query || undefined }, controller.signal),
        signal: controller.signal,
        onProgress: (loaded, total) =>
          setExportProgress(`Preparing export: ${loaded.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} styles…`)
      });
      return filterStyles(all, query);
    } catch {
      if (!controller.signal.aborted) setError('Could not load the styles to export.');
      return null;
    } finally {
      if (exportAbortRef.current === controller) {
        exportAbortRef.current = null;
        setExportProgress(null);
      }
    }
  };

  const closeExport = () => setExportAnchorEl(null);

  const handleExportCsv = async () => {
    closeExport();
    const filteredStyles = await loadAllMatchingStyles();
    if (!filteredStyles) return;
    const rows = flattenStylesToExportRows(filteredStyles);
    const filename = `catalogue_${new Date().toISOString().slice(0, 10)}.csv`;
    if (rows.length === 0) {
      // Headers, not a crash (and not a silent nothing): an empty filter result
      // still downloads a header row.
      downloadCSV(filename, [], [...CATALOGUE_EXPORT_HEADERS]);
    } else {
      // The reused exporter derives its columns from the row keys; the cast is a
      // shape adaptation, not a lie — every key it prefers is present.
      downloadInventoryTableCsv(filename, rows as unknown as InventoryItem[]);
    }
  };

  const handleExportPdf = async () => {
    closeExport();
    const filteredStyles = await loadAllMatchingStyles();
    if (!filteredStyles) return;
    try {
      const logoDataUrl = await loadLogoAsDataUrl(logoUrl as unknown as string).catch(() => undefined);
      const { kpis, categories, alerts } = buildCataloguePdfData(filteredStyles);
      await downloadInventoryPdf({
        title: 'Catalogue Report',
        subtitle: `Generated on ${new Date().toLocaleDateString()}${query ? ` — filtered: “${query}”` : ''}`,
        kpis,
        categories,
        alerts,
        logoDataUrl
      });
    } catch {
      setError('Could not build the catalogue PDF.');
    }
  };

  // ---------------------------------------------------------------------------
  // Item detail / metadata edit, from the variant panel. Both need the flat item
  // record, which the variant row does not carry — fetch it on demand.
  // ---------------------------------------------------------------------------
  const openItemModal = async (mode: 'view' | 'edit') => {
    if (!selected || !currentRole?.company_id) return;
    setItemError(null);
    try {
      const item = await getItemDetails(String(selected.inventory_item_id), currentRole.company_id);
      setModalItem(item);
      if (mode === 'view') setDetailsOpen(true);
      else setEditOpen(true);
    } catch {
      setItemError('Could not load the item record for this variant.');
    }
  };

  const handleEditClosed = () => {
    setEditOpen(false);
    // The modal closes on save and on cancel alike; a reload is cheap and a
    // stale name/price on the row is not.
    load();
    refreshStats();
  };

  return (
    <Stack spacing={2}>
      {/*
        Above the catalogue on purpose: what is about to run out is the one thing
        on this page that has a deadline. It loads independently, so a slow or
        failed reorder check never delays the styles below it.
      */}
      <StockoutStrip />

      {/* Absorbed stats strip — unique items, QOH, low/out of stock, value. */}
      <InventoryStats />

      <MainCard
        title="Styles"
        secondary={
          <Stack direction="row" spacing={1} alignItems="center">
            {loading && <CircularProgress size={18} />}
            <Tooltip title="Reload">
              <IconButton size="small" onClick={load}>
                <IconRefresh size={18} />
              </IconButton>
            </Tooltip>
            <Button size="small" variant="outlined" startIcon={<IconFileTypeCsv size={16} />} onClick={() => setImportOpen(true)}>
              Import CSV
            </Button>
            <Tooltip title="Export the current filtered view">
              <IconButton size="small" disabled={Boolean(exportProgress)} onClick={(event) => setExportAnchorEl(event.currentTarget)}>
                <IconDownload size={18} />
              </IconButton>
            </Tooltip>
            <Button size="small" variant="contained" startIcon={<IconPlus size={16} />} onClick={() => setCreateOpen(true)}>
              New style
            </Button>
          </Stack>
        }
      >
        <Stack spacing={2}>
          <TextField
            size="small"
            label="Search styles"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            sx={{ maxWidth: 320 }}
            helperText="Matches name, style code, category or brand."
          />

          {error && <Alert severity="error">{error}</Alert>}
          {exportProgress && (
            <Typography variant="body2" color="text.secondary" role="status">
              {exportProgress}
            </Typography>
          )}

          <TableContainer sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell width={40} />
                  <TableCell>Style</TableCell>
                  <TableCell>Code</TableCell>
                  <TableCell>Category</TableCell>
                  <TableCell>Axes</TableCell>
                  <TableCell align="right">Variants</TableCell>
                  <TableCell align="right">On hand</TableCell>
                  <TableCell align="right">Details</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {products.length === 0 && !loading && !error && (
                  <TableRow>
                    <TableCell colSpan={8}>
                      <Typography variant="body2" color="text.secondary">
                        {query
                          ? `No styles match “${query}”.`
                          : 'No styles yet. Existing items were grouped into styles by the backfill; create a new style to build a size × colour matrix.'}
                      </Typography>
                    </TableCell>
                  </TableRow>
                )}
                {products.map((product) => {
                  const isOpen = expanded === product.id;
                  return [
                    <TableRow key={product.id} hover>
                      <TableCell>
                        <IconButton size="small" onClick={() => setExpanded(isOpen ? null : product.id)}>
                          {isOpen ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
                        </IconButton>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2">{product.name}</Typography>
                      </TableCell>
                      <TableCell>{product.style_code || '—'}</TableCell>
                      <TableCell>{product.category || '—'}</TableCell>
                      <TableCell>
                        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                          {product.sizes.length > 0 && <Chip size="small" variant="outlined" label={`${product.sizes.length} sizes`} />}
                          {product.colors.length > 0 && <Chip size="small" variant="outlined" label={`${product.colors.length} colours`} />}
                          {product.sizes.length === 0 && product.colors.length === 0 && (
                            <Typography variant="caption" color="text.secondary">
                              Single variant
                            </Typography>
                          )}
                        </Stack>
                      </TableCell>
                      <TableCell align="right">{product.variant_count}</TableCell>
                      <TableCell align="right">{formatQuantity(product.total_on_hand)}</TableCell>
                      <TableCell align="right">
                        {/* Composition, care, origin, fit notes and the
                            per-size measurements the register renders. */}
                        <Button size="small" onClick={() => setDetailStyle(product)}>
                          Edit
                        </Button>
                      </TableCell>
                    </TableRow>,
                    <TableRow key={`${product.id}-detail`}>
                      <TableCell colSpan={8} sx={{ py: 0, borderBottom: isOpen ? undefined : 'none' }}>
                        <Collapse in={isOpen} unmountOnExit>
                          <Box sx={{ py: 2 }}>
                            <StyleMatrixGrid variants={product.variants} onSelectVariant={selectVariant} />
                          </Box>
                        </Collapse>
                      </TableCell>
                    </TableRow>
                  ];
                })}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination
            component="div"
            count={totalStyles}
            page={Math.max(0, page - 1)}
            rowsPerPage={pageSize}
            rowsPerPageOptions={STYLES_PAGE_SIZE_OPTIONS}
            onPageChange={(_event, next) => {
              setExpanded(null);
              setPage(next + 1);
            }}
            onRowsPerPageChange={(event) => {
              setExpanded(null);
              setPageSize(Number(event.target.value));
              setPage(1);
            }}
            labelDisplayedRows={() =>
              pageRangeLabel({ current_page: page, page_size: pageSize, total_items: totalStyles }, products.length) ?? ''
            }
          />
        </Stack>
      </MainCard>

      {selected && (
        <MainCard
          title={`${selected.name}${selected.sku ? ` · ${selected.sku}` : ''}`}
          secondary={
            <Stack direction="row" spacing={1} alignItems="center">
              {stockLoading && <CircularProgress size={18} />}
              <Button size="small" onClick={() => openItemModal('view')}>
                Details
              </Button>
              <Button size="small" onClick={() => openItemModal('edit')}>
                Edit item
              </Button>
              <Button size="small" variant="outlined" onClick={() => setAdjustOpen(true)} disabled={!stock}>
                Adjust stock
              </Button>
              <Button size="small" onClick={() => setSelected(null)}>
                Close
              </Button>
            </Stack>
          }
        >
          <Stack spacing={2}>
            {stock && (
              <>
                <Typography variant="body2">{describeAvailability(stock)}</Typography>
                <StockLevelChips stock={stock} reorderPoint={selected.reorder_point} isRecurring={selected.is_recurring} />
              </>
            )}
            {!stock && !stockLoading && <Alert severity="warning">Could not load stock for this variant.</Alert>}
            {itemError && <Alert severity="error">{itemError}</Alert>}

            <Divider />
            <Typography variant="subtitle1">Stock ledger</Typography>
            <MovementHistory itemId={selected.inventory_item_id} locations={locations} refreshKey={refreshKey} />
          </Stack>
        </MainCard>
      )}

      <NewStyleDialog open={createOpen} onClose={() => setCreateOpen(false)} onCreated={load} />

      <EditStyleDialog open={!!detailStyle} style={detailStyle} onClose={() => setDetailStyle(null)} onSaved={load} />

      {selected && (
        <StockAdjustDialog
          open={adjustOpen}
          onClose={() => setAdjustOpen(false)}
          onAdjusted={() => {
            setRefreshKey((key) => key + 1);
            load();
          }}
          itemId={selected.inventory_item_id}
          itemName={selected.name}
          stock={stock}
          locations={locations}
        />
      )}

      <InventoryCSVImportModal open={importOpen} onClose={() => setImportOpen(false)} />

      <InventoryDetailsModal open={detailsOpen} onClose={() => setDetailsOpen(false)} item={modalItem} />

      {/* metadataOnly: quantity edits are ledger movements (Adjust stock), never form writes. */}
      <InventoryModal open={editOpen} onClose={handleEditClosed} mode="edit" item={modalItem} metadataOnly />

      <Menu
        anchorEl={exportAnchorEl}
        open={Boolean(exportAnchorEl)}
        onClose={closeExport}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <MenuItem onClick={handleExportCsv}>Download CSV</MenuItem>
        <MenuItem onClick={handleExportPdf}>Download PDF Report</MenuItem>
      </Menu>
    </Stack>
  );
}
