import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import {
  parseApiCatalogContract,
  parseApiSchemaBundleContract
} from '../src/api-contracts/parser';

type RecordValue = Record<string, unknown>;
type Schema = {
  id: string;
  required_fields: string[];
  optional_fields?: string[];
  request_headers?: Array<{ name: string }>;
  properties?: RecordValue;
};

const coreFile = 'contracts/apis/core-api/product-credentials.yaml';
const coreRevokeFile = 'contracts/apis/core-api/product-credentials-revoke.yaml';
const coreSessionsFile = 'contracts/apis/core-api/product-credential-sessions.yaml';
const coreVerifyFile = 'contracts/apis/core-api/product-credentials-verify.yaml';
const moneyFile = 'contracts/apis/money-api/aequivell-credits.yaml';
const moneyReadFile = 'contracts/apis/money-api/aequivell-credits-read.yaml';
const catalogFile = 'contracts/apis/catalog.yaml';

function readYaml(file: string): RecordValue {
  return parse(readFileSync(join(process.cwd(), file), 'utf8')) as RecordValue;
}

function schemaAt(file: string, id: string): Schema {
  const bundle = readYaml(file).schema_bundle as { schemas: Schema[] };
  const schema = bundle.schemas.find((candidate) => candidate.id === id);
  if (!schema) throw new Error(`Expected schema ${id}.`);
  return schema;
}

function routeAt(operationId: string) {
  const catalog = parseApiCatalogContract(
    readFileSync(join(process.cwd(), catalogFile), 'utf8')
  );
  const route = catalog.routes.find((candidate) => candidate.operationId === operationId);
  if (!route) throw new Error(`Expected route ${operationId}.`);
  return route;
}

describe('Aequivell product credentials and credit wire', () => {
  it('keeps the Core credential lifecycle bounded and non-replayable', () => {
    const core = readYaml(coreFile).product_credential_contract as RecordValue;
    expect(core).toMatchObject({
      status: 'contract-only',
      runtime_status: 'default-disabled',
      base_url: null,
      product_ref: 'aequivell',
      audience: 'aequivell-money',
      token_ttl_seconds_max: 900,
      refresh_token_supported: 'opt_in',
      refresh_token_lifetime_max_seconds: 604800,
      persist_session_default: false,
      opt_out_response: 'exact_legacy_credential_fields',
      opt_in_response: 'legacy_credential_fields_plus_refresh_pair',
      one_credential_per_challenge: true,
      replay_token_policy: 'never_regenerate_plaintext_for_unknown_or_replayed_issuance',
      receipt_to_bearer_shortcut: 'forbidden',
      seeded_grants: false,
      seeded_clients: false,
      seeded_prices: false
    });
    expect(core.scopes).toEqual([
      'aequivell:entitlements:read',
      'aequivell:credits:read',
      'aequivell:credits:reserve',
      'aequivell:credits:capture',
      'aequivell:credits:release'
    ]);
    expect(core.tenant_ref_meaning).toBe('identity_and_consent_audit_tenant');
    expect(core.identity_tenant_equality_required).toBe(false);
    expect(core.personal_wallet_tenant_mapping).toBe(
      'money_derives_from_verified_personal_account_ref_using_existing_customer_wallet_convention'
    );
    expect(core.required_request_headers).toEqual(expect.arrayContaining([
      'idempotency-key', 'x-zdp-edge-signature'
    ]));
    const revokeContract = readYaml(coreRevokeFile).product_credential_revoke_contract as RecordValue;
    expect(revokeContract.required_request_headers).toEqual([
      'authorization', 'x-request-id', 'x-trace-id', 'idempotency-key',
      'x-zdp-edge-proof-version', 'x-zdp-edge-key-id', 'x-zdp-edge-timestamp',
      'x-zdp-edge-signature', 'x-zdp-client-ip-hash', 'x-zdp-device-fingerprint-hash'
    ]);
    const verifyContract = readYaml(coreVerifyFile).product_credential_verify_contract as RecordValue;
    expect(verifyContract).toMatchObject({
      request_authentication: 'private_service_bearer',
      service_id: 'money-api',
      service_audience: 'core-api',
      service_capability: 'product-credentials:verify',
      idempotency_key_required: false,
      required_request_headers: ['authorization', 'x-request-id', 'x-trace-id', 'x-zdp-audit-request-id']
    });

    const issue = schemaAt(coreFile, 'ProductCredentialIssueResponse');
    expect(issue.required_fields).toEqual([
      'credential_ref', 'access_token', 'product_ref', 'audience',
      'device_ref', 'scopes', 'expires_at'
    ]);
    expect(issue.optional_fields).toEqual(['refresh_token', 'refresh_expires_at']);
    const issueRequest = schemaAt(coreFile, 'ProductCredentialIssueRequest');
    expect(issueRequest.optional_fields).toEqual(['persist_session']);
    const refresh = schemaAt(coreSessionsFile, 'ProductCredentialRefreshResponse');
    expect(refresh.required_fields).toEqual([
      'credential_ref', 'access_token', 'product_ref', 'audience', 'device_ref',
      'scopes', 'expires_at', 'refresh_token', 'refresh_expires_at'
    ]);
    expect(schemaAt(coreSessionsFile, 'ProductCredentialRefreshRequest').required_fields)
      .toEqual(['refresh_token', 'device_ref']);
    expect(schemaAt(coreSessionsFile, 'ProductCredentialSessionRevokeRequest').required_fields)
      .toEqual(['refresh_token', 'device_ref']);
    expect(schemaAt(coreSessionsFile, 'ProductCredentialSessionRevokeResponse').required_fields)
      .toEqual([]);
    const verify = schemaAt(coreVerifyFile, 'ProductCredentialVerifyResponse');
    expect(verify.required_fields).toEqual([
      'credential_ref', 'product_ref', 'audience', 'subject_ref',
      'tenant_ref', 'personal_account_ref', 'device_ref', 'scopes',
      'expires_at'
    ]);
    expect(verify.required_fields).not.toContain('access_token');

    expect(routeAt('core.auth.product_credentials.create')).toMatchObject({
      method: 'POST', path: '/v1/auth/product-credentials', authRequired: false
    });
    expect(routeAt('core.auth.product_credentials.refresh')).toMatchObject({
      method: 'POST', path: '/v1/auth/product-credentials/refresh',
      sessionEffect: 'refresh', idempotency: 'required_idempotency_key',
      requestSchemaRef: `${coreSessionsFile}#ProductCredentialRefreshRequest`
    });
    expect(routeAt('core.auth.product_credentials.session_revoke')).toMatchObject({
      method: 'POST', path: '/v1/auth/product-credentials/session-revoke',
      sessionEffect: 'revoke', idempotency: 'required_idempotency_key',
      responseSchemaRef: `${coreSessionsFile}#ProductCredentialSessionRevokeResponse`
    });
    expect(routeAt('core.auth.product_credentials.revoke')).toMatchObject({
      method: 'POST', path: '/v1/auth/product-credentials/revoke',
      successStatuses: [200], authRequired: true,
      responseSchemaRef: 'contracts/apis/core-api/product-credentials-revoke.yaml#ProductCredentialRevokeResponse'
    });
    expect(routeAt('core.internal.product_credentials.verify')).toMatchObject({
      method: 'POST', path: '/v1/internal/product-credentials/verify',
      authRequired: true,
      idempotency: 'not_required',
      exportPolicy: 'internal_money_service_only_not_sdk_or_public_docs'
    });
    expect(schemaAt(coreVerifyFile, 'ProductCredentialVerifyRequest').request_headers)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'x-zdp-audit-request-id' })
      ]));
    expect(schemaAt(coreFile, 'ProductCredentialIssueRequest').request_headers)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'x-zdp-edge-signature' })
      ]));
  });

  it('keeps Money final spend and state transitions server-authoritative', () => {
    const money = readYaml(moneyFile).aequivell_credit_contract as RecordValue;
    expect(money).toMatchObject({
      status: 'contract-only',
      runtime_status: 'default-disabled',
      base_url: null,
      product_ref: 'aequivell',
      audience: 'aequivell-money',
      cache_control: 'no-store',
      seeded_grants: false,
      seeded_prices: false,
      migrated_balance_ledger: false,
      require_core_tenant_equal_money_wallet_tenant: false,
      wallet_tenant_derivation: 'verified_personal_account_ref_existing_customer_wallet_convention'
    });
    expect(money.hold_states).toEqual(['active', 'captured', 'released', 'expired']);
    expect(money.quote_policy).toContain('no_client_price_or_count');
    expect(money.reservation_policy).toContain('one_unit_per_action_full_reservation');
    expect(money.settlement_policy).toContain('full_held_amount');
    expect(money.idempotency_policy).toContain('exact_payload_digest');
    expect(money.replay_verification_policy).toContain('before_every_request');
    expect(money.verification_policy).toContain('no_receipt_bearer_shortcut');
    expect(money.request_credentials).toEqual({
      read: ['product_bearer', 'request_id', 'trace_id'],
      mutation: ['product_bearer', 'idempotency_key', 'request_id', 'trace_id']
    });

    const amount = (schemaAt(moneyFile, 'AequivellCreditQuoteResponse').properties?.amount_credit_unit) as { type?: string };
    expect(amount.type).toBe('string');
    const hold = schemaAt(moneyFile, 'AequivellCreditMutationHoldResponse');
    expect(hold.required_fields).toEqual([
      'hold_ref', 'quote_ref', 'operation_ref', 'feature_ref', 'state',
      'amount_credit_unit', 'expires_at'
    ]);
    expect(hold.optional_fields).toEqual(['receipt_ref']);
    expect(hold.properties?.state).toMatchObject({
      enum: ['active', 'captured', 'released', 'expired']
    });

    for (const operationId of [
      'money.aequivell.entitlements.read',
      'money.aequivell.credits.balance.read',
      'money.aequivell.credits.status.read'
    ]) {
      expect(routeAt(operationId)).toMatchObject({
        method: 'POST',
        path: expect.stringMatching(/^\/v1\/products\/aequivell\//),
        authRequired: true,
        idempotency: 'not_required',
        exportPolicy: 'product_scoped_contract_only_default_disabled'
      });
    }
    const readContract = readYaml(moneyReadFile).aequivell_credit_read_contract as RecordValue;
    expect(readContract.request_metadata).toBe('required_request_id_and_trace_id');
    expect(readContract.idempotency_key_required).toBe(false);
    for (const operationId of [
      'money.aequivell.credits.quote.create',
      'money.aequivell.credits.reserve.create',
      'money.aequivell.credits.capture.create',
      'money.aequivell.credits.release.create'
    ]) {
      expect(routeAt(operationId)).toMatchObject({
        method: 'POST',
        path: expect.stringMatching(/^\/v1\/products\/aequivell\//),
        authRequired: true,
        idempotency: 'required_idempotency_key',
        exportPolicy: 'product_scoped_contract_only_default_disabled'
      });
    }
  });

  it('loads all new schema bundles through the existing parser', () => {
    for (const file of [coreFile, coreSessionsFile, coreRevokeFile, coreVerifyFile, moneyFile, moneyReadFile]) {
      const bundle = parseApiSchemaBundleContract(
        readFileSync(join(process.cwd(), file), 'utf8'), file
      );
      expect(bundle.status).toBe('contract-only');
    }
  });
});
