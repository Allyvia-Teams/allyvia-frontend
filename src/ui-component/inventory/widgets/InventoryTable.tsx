import React from 'react';
import { AllyviaPaginatedTable, ServerTableControl, TableColumnConfig } from 'ui-component/common/AllyviaPaginatedTable';

type Props = {
  rows: any[];
  columns: TableColumnConfig[];
  onRowClick?: (params: any) => void;
  checkboxSelection?: boolean;
  onSelectionChange?: (ids: string[]) => void;
  /** The Items view passes this: rows are one server page, and the server searches, filters and sorts. */
  server?: ServerTableControl;
};

export const InventoryTableSection: React.FC<Props> = ({ rows, columns, onRowClick, checkboxSelection, onSelectionChange, server }) => {
  // Each of these is a filter GET /inventory/ applies itself.
  const backendFilterFields = server ? ['category', 'item_type', 'status'] : ['category', 'item_type'];
  return (
    <AllyviaPaginatedTable
      rows={rows}
      columns={columns}
      showFilters={true}
      filterFields={backendFilterFields}
      title="Inventory Items"
      showPagination={true}
      height={500}
      showColumnSelector={true}
      onRowClick={onRowClick}
      checkboxSelection={checkboxSelection}
      onSelectionChange={onSelectionChange}
      server={server}
    />
  );
};

export default InventoryTableSection;
export { InventoryTableSection as InventoryTable };
