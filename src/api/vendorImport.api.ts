// api/vendorImport.api.ts
//
// The vendor file import (Vendors tab): drop a file, read the plan, answer any
// questions, commit. Transport only. The wording and button rules live in
// views/inventory/vendorImport.ts, which is importable without axios.
//
// Company scoping is implicit via the X-Role-ID header attached by utils/axios.

import axiosServices from 'utils/axios';

import type { PurchaseOrder } from 'api/inventoryPurchasing.api';
import { incomingOrdersQuery } from 'views/inventory/vendorImport';
import type { VendorCommitResult, VendorImport, VendorImportPatch } from 'views/inventory/vendorImport';

export type { VendorCommitResult, VendorImport, VendorImportPatch };

const BASE_URL = '/inventory';

// Reading a PDF can involve a model call, and the shared axios instance gives up
// after 20 s. A large zip of photos needs longer still.
const UPLOAD_TIMEOUT_MS = 120_000;

export interface CreateVendorImportOptions {
  /** A Faire photos zip, sent alongside the CSV. */
  photos?: File | null;
  /** Pre-chosen vendor (the per-vendor Upload button). */
  supplierId?: string | null;
  destinationId?: string | null;
}

/** POST inventory/vendor-imports/. Returns the plan; nothing has been written. */
export const createVendorImport = async (file: File, options: CreateVendorImportOptions = {}): Promise<VendorImport> => {
  const form = new FormData();
  form.append('file', file);
  if (options.photos) form.append('photos', options.photos);
  if (options.supplierId) form.append('supplier', options.supplierId);
  if (options.destinationId) form.append('destination', options.destinationId);
  const response = await axiosServices.post<VendorImport>(`${BASE_URL}/vendor-imports/`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: UPLOAD_TIMEOUT_MS
  });
  return response.data;
};

/** PATCH: an answer to a question, a row flag, a vendor confirmation. Returns the re-plan. */
export const updateVendorImport = async (importId: string, patch: VendorImportPatch): Promise<VendorImport> => {
  const response = await axiosServices.patch<VendorImport>(`${BASE_URL}/vendor-imports/${importId}/`, patch);
  return response.data;
};

/**
 * Write it. `idempotencyKey` is minted once per opening of the dialog and reused
 * by every press of Import, so a double click or a second tab cannot make two
 * sets of orders (see utils/idempotency).
 */
export const commitVendorImport = async (importId: string, idempotencyKey: string): Promise<VendorCommitResult> => {
  const response = await axiosServices.post<VendorCommitResult>(
    `${BASE_URL}/vendor-imports/${importId}/commit/`,
    {},
    { headers: { 'Idempotency-Key': idempotencyKey } }
  );
  return response.data;
};

export const getVendorImport = async (importId: string): Promise<VendorImport> => {
  const response = await axiosServices.get<VendorImport>(`${BASE_URL}/vendor-imports/${importId}/`);
  return response.data;
};

/** Purchase orders still on their way, newest first. */
export const listIncomingOrders = async (): Promise<PurchaseOrder[]> => {
  const response = await axiosServices.get<PurchaseOrder[]>(`${BASE_URL}/purchase-orders/?${incomingOrdersQuery()}`);
  return response.data;
};
