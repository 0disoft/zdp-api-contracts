import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseAbuseChallengeContract,
  parseAccessDecisionContract,
  parseApiCatalogContract,
  parseApiSchemaBundleContract,
  parseCalculatorCatalogContract,
  parseCalculatorConformanceContract,
  parseCreditPurchaseContract,
  parseCustomerPolicyRegistryContract,
  parseErrorEnvelopeContract,
  parseOidcClientRegistryContract,
  parseOidcProductSessionContract,
  parseOidcProviderRuntimeContract,
  parseProductLinkHandoffContract,
  parseRouteContract,
  parseSdkGenerationInputContract,
  parseSensitiveActionAuthorizationContract,
  parseWebhookContract
} from '../src/api-contracts/parser';
import { CANONICAL_FORBIDDEN_VALUES } from '../src/api-contracts/forbidden-values';
import type { ApiContracts } from '../src/api-contracts/types';
import { buildApiExportPlan } from '../src/api-export-plan/plan';

describe('api export plan', () => {
  it('rejects transport header collisions before building SDK operations', () => {
    const original = loadCommittedContracts();
    const route = original.apiCatalog.routes.find(route => route.requestIdRequired)!;
    const headers = original.route.serviceRequestMetadataHeaders?.[route.serviceId] ?? original.route.requestMetadataHeaders!;
    for (const name of [headers.requestId.toLowerCase(), headers.requestId.toUpperCase()]) {
      const contracts: ApiContracts = { ...original, schemaBundles: original.schemaBundles.map(bundle => ({ ...bundle,
        schemas: bundle.schemas.map(schema => `${bundle.file}#${schema.id}` === route.requestSchemaRef ? { ...schema,
          requestHeaders: [{ name, value: 'fixture', requiredWhen: 'always' as const }]
        } : schema)
      })) };
      const result = buildApiExportPlan(contracts);
      expect(result.ok).toBe(false);
      expect(result.plan).toBeNull();
      expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'API_EXPORT_PLAN_REQUEST_HEADER_COLLISION' }));
    }
  });
  it('builds a dry-run plan without writing generated artifacts', () => {
    const result = buildApiExportPlan(loadCommittedContracts());

    expect(result.ok).toBe(true);
    expect(result.diagnostics).toEqual([]);
    const plan = result.plan;
    expect(plan).not.toBeNull();
    if (plan === null) {
      throw new Error('Expected API export plan to be built.');
    }

    expect(plan).toMatchObject({
      status: 'plan-only',
      writesArtifacts: false,
      publishesSchemas: false,
      sdkTargets: ['typescript', 'dart', 'rust'],
      traceFields: ['request_id', 'trace_id'],
      clientRuntimeMetadata: [
        'typed_fetch_operation_map',
        'standard_error_envelope_normalization',
        'request_id_propagation',
        'trace_id_propagation',
        'timeout_ms_option',
        'abort_signal_option',
        'idempotency_key_required_for_mutations',
        'no_content_response_body_handling'
      ],
      noContentSuccessStatuses: [204],
      mutatingMethodsRequiringIdempotency: ['POST', 'PUT', 'PATCH', 'DELETE'],
      requiredMutationIdempotencyPolicy: 'required_idempotency_key'
    });
    expect(plan.operationIds).toEqual([
      'platform.support.case_detail_reads.create',
      'platform.support.case_status_changes.create',
      'platform.support.case_replies.create',
      'core.auth.registrations.create',
      'core.auth.sessions.create',
      'core.auth.sessions.refresh',
      'core.auth.sessions.revoke_current',
      'core.auth.sessions.get_current',
      'core.account.settings_overview.get',
      'core.account.preferences.get',
      'core.account.preferences.update',
      'core.access.authorization_decisions.create',
      'core.auth.product_link_challenges.create',
      'core.auth.product_link_challenges.complete',
      'core.auth.product_link_challenges.exchange',
      'core.auth.recovery_requests.create',
      'core.auth.passkey_challenges.create',
      'core.auth.passkey_assertions.verify',
      'core.auth.passkey_login_begin.create',
      'core.auth.passkey_login_complete.create',
      'core.auth.oauth_callbacks.accept',
      'core.referral.uses.create',
      'money.referral_rewards.status.get',
      'money.credit_pack_catalog_projections.get',
      'money.credit_checkout_intents.create',
      'money.credit_checkout_intents.status.get',
      'money.credit_checkout_return_receipts.exchange',
      'platform.abuse.challenges.issue',
      'platform.abuse.challenges.redeem',
      'platform.abuse.verifications.verify',
      'platform.abuse.health.get',
      'core.accounts.personal_scope.get_current',
      'core.accounts.orchid_visitor_access.change'
    ]);
    expect(plan.typedFetchOperationMap).toMatchObject({
      'core.auth.sessions.create': {
        operationId: 'core.auth.sessions.create',
        method: 'POST',
        path: '/v1/auth/sessions',
        successStatuses: [201],
        requestSchemaRef:
          'contracts/apis/core-api/auth-session.yaml#AuthSessionCreateRequest',
        responseSchemaRef:
          'contracts/apis/core-api/auth-session.yaml#AuthSessionCreateResponse',
        authRequired: false,
        idempotency: 'required_idempotency_key',
        requestIdRequired: true,
        traceIdRequired: true,
        errorCodes: expect.arrayContaining([
          'authentication_failed',
          'idempotency_conflict'
        ])
      },
      'core.auth.sessions.get_current': {
        method: 'GET',
        path: '/v1/auth/sessions/current',
        authRequired: true,
        idempotency: 'not_required',
        requestSchemaRef:
          'contracts/apis/core-api/auth-session-consumer.yaml#AuthSessionCurrentGetRequest',
        responseSchemaRef:
          'contracts/apis/core-api/auth-session-consumer.yaml#AuthSessionCurrentGetResponse'
      },
      'core.account.settings_overview.get': {
        method: 'GET',
        path: '/v1/account-settings/overview',
        authRequired: true,
        idempotency: 'not_required',
        requestSchemaRef:
          'contracts/apis/core-api/account-settings-overview.yaml#AccountSettingsOverviewGetRequest',
        responseSchemaRef:
          'contracts/apis/core-api/account-settings-overview.yaml#AccountSettingsOverviewGetResponse'
      },
      'core.access.authorization_decisions.create': {
        method: 'POST',
        path: '/v1/access/authorization-decisions',
        successStatuses: [201],
        authRequired: true,
        idempotency: 'required_idempotency_key',
        requestSchemaRef:
          'contracts/apis/core-api/access-decision.yaml#AccessAuthorizationDecisionCreateRequest',
        responseSchemaRef:
          'contracts/apis/core-api/access-decision.yaml#AccessAuthorizationDecisionCreateResponse',
        errorCodes: expect.arrayContaining([
          'authentication_failed',
          'policy_unavailable',
          'idempotency_conflict'
        ])
      },
      'core.auth.sessions.revoke_current': {
        method: 'DELETE',
        path: '/v1/auth/sessions/current',
        successStatuses: [204],
        responseSchemaRef: null,
        responseBodyMode: 'none'
      },
      'money.referral_rewards.status.get': {
        method: 'GET',
        path: '/v1/referrals/uses/{referral_use_ref}/reward-status',
        authRequired: true,
        idempotency: 'not_required'
      }
    });
    expect(plan.schemaModelMap).toMatchObject({
      'contracts/apis/core-api/auth-session.yaml#AuthSessionCreateRequest': {
        schemaRef:
          'contracts/apis/core-api/auth-session.yaml#AuthSessionCreateRequest',
        schemaId: 'AuthSessionCreateRequest',
        sourceContract: 'contracts/apis/core-api/auth-session.yaml',
        serviceId: 'core-api',
        ownerBoundary: 'identity',
        status: 'contract-only',
        kind: 'request',
        carriesSecretMaterial: true,
        requiredFields: ['login_identifier', 'verifier'],
        optionalFields: [],
        secretFields: ['verifier'],
        sessionEffect: null
      },
      'contracts/apis/core-api/product-link.yaml#ProductLinkChallengeExchangeResponse': {
        kind: 'response',
        requiredFields: [
          'link_receipt_ref',
          'subject_ref',
          'consent_receipt_ref',
          'verified_at'
        ],
        optionalFields: ['workspace_ref'],
        sessionEffect: 'none'
      },
      'contracts/apis/core-api/access-decision.yaml#AccessAuthorizationDecisionCreateResponse': {
        ownerBoundary: 'access',
        kind: 'response',
        requiredFields: expect.arrayContaining([
          'decision_ref',
          'decision',
          'policy_version',
          'data_revision',
          'decision_expires_at',
          'obligations'
        ]),
        sessionEffect: 'none'
      },
      'contracts/apis/abuse-api/challenge.yaml#AbuseVerificationVerifyRequest': {
        kind: 'request',
        requiredFields: [
          'verification_ref',
          'consumer_operation_ref',
          'product_ref',
          'environment',
          'action'
        ],
        secretFields: ['verification_ref']
      },
      'contracts/apis/abuse-api/challenge.yaml#AbuseChallengeRedeemResponse': {
        carriesSecretMaterial: true,
        secretFields: ['verification_ref']
      },
      'contracts/apis/money-api/referral-reward.yaml#ReferralRewardStatusGetResponse': {
        schemaId: 'ReferralRewardStatusGetResponse',
        serviceId: 'money-api',
        ownerBoundary: 'money',
        kind: 'response',
        requiredFields: expect.arrayContaining([
          'reward_status',
          'campaign_policy_version'
        ]),
        sessionEffect: 'none'
      }
    });
    expect(Object.keys(plan.typedFetchOperationMap)).toEqual([
      ...plan.operationIds
    ]);
    for (const operation of Object.values(plan.typedFetchOperationMap)) {
      expect(plan.schemaModelMap[operation.requestSchemaRef]).toBeDefined();
      if (operation.responseSchemaRef === null) {
        expect(operation.responseBodyMode).toBe('none');
      } else {
        expect(operation.responseBodyMode).toBe('schema');
        expect(plan.schemaModelMap[operation.responseSchemaRef]).toBeDefined();
      }
    }
    expect(
      plan.schemaModelMap[
        'contracts/apis/core-api/auth-session.yaml#AuthSessionRevokeCurrentResponse'
      ]
    ).toBeUndefined();
    expect(plan.outputs.map((output) => output.kind)).toEqual([
      'openapi',
      'sdk_generation_input',
      'webhook_schema',
      'docs_contract'
    ]);
    expect(
      plan.outputs.find((output) => output.kind === 'openapi')?.requiredMetadata
    ).toContain('operation_id');
    expect(
      plan.outputs.find((output) => output.kind === 'openapi')
        ?.requiredMetadata
    ).toContain('success_statuses');
    expect(
      plan.outputs.find((output) => output.kind === 'openapi')
        ?.sourceContracts
    ).toContain('contracts/apis/catalog.yaml');
    expect(
      plan.outputs.find((output) => output.kind === 'openapi')
        ?.sourceContracts
    ).toContain('contracts/apis/core-api/auth-session.yaml');
    const docsContract = plan.outputs.find(
      (output) => output.kind === 'docs_contract'
    );
    for (const forbiddenValue of CANONICAL_FORBIDDEN_VALUES) {
      expect(docsContract?.forbiddenValues).toContain(forbiddenValue);
    }
    expect(
      plan.outputs.find((output) => output.kind === 'docs_contract')
        ?.requiredMetadata
    ).toContain('success_statuses');
  });

  it('fails when SDK input no longer mirrors route metadata', () => {
    const contracts = loadCommittedContracts();
    const result = buildApiExportPlan({
      ...contracts,
      route: {
        ...contracts.route,
        requiredPerRoute: [
        ...contracts.route.requiredPerRoute,
          'cost_metering_ref'
        ]
      },
      apiCatalog: {
        ...contracts.apiCatalog,
        routeDefinitionRequiredFields: [
          ...contracts.apiCatalog.routeDefinitionRequiredFields,
          'cost_metering_ref'
        ]
      }
    });

    expect(result.ok).toBe(false);
    expect(result.plan).toBeNull();
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toContain(
      'API_EXPORT_PLAN_ROUTE_METADATA_DRIFT'
    );
  });

  it('fails when SDK input drops traceable error metadata', () => {
    const contracts = loadCommittedContracts();
    const result = buildApiExportPlan({
      ...contracts,
      errorEnvelope: {
        ...contracts.errorEnvelope,
        optionalFields: [
          ...contracts.errorEnvelope.optionalFields,
          'support_ticket_url'
        ]
      }
    });

    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toContain(
      'API_EXPORT_PLAN_ERROR_METADATA_DRIFT'
    );
  });

  it('fails when SDK input drops typed fetch client runtime metadata', () => {
    const contracts = loadCommittedContracts();
    const result = buildApiExportPlan({
      ...contracts,
      sdkGenerationInput: {
        ...contracts.sdkGenerationInput,
        requiredClientRuntimeMetadata:
          contracts.sdkGenerationInput.requiredClientRuntimeMetadata.filter(
            (metadata) => metadata !== 'abort_signal_option'
          )
      }
    });

    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toContain(
      'API_SDK_CLIENT_RUNTIME_METADATA_MISSING'
    );
  });

  it('fails when API catalog no longer mirrors SDK route metadata', () => {
    const contracts = loadCommittedContracts();
    const result = buildApiExportPlan({
      ...contracts,
      apiCatalog: {
        ...contracts.apiCatalog,
        routeDefinitionRequiredFields:
          contracts.apiCatalog.routeDefinitionRequiredFields.filter(
            (field) => field !== 'success_statuses'
          )
      }
    });

    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toContain(
      'API_CATALOG_ROUTE_FIELD_MISSING'
    );
  });
});

function loadCommittedContracts(): ApiContracts {
  return {
    route: parseRouteContract(
      readFileSync(join(process.cwd(), 'contracts', 'route-contract.yaml'), 'utf8')
    ),
    errorEnvelope: parseErrorEnvelopeContract(
      readFileSync(join(process.cwd(), 'contracts', 'error-envelope.yaml'), 'utf8')
    ),
    webhook: parseWebhookContract(
      readFileSync(join(process.cwd(), 'contracts', 'webhook-contract.yaml'), 'utf8')
    ),
    sdkGenerationInput: parseSdkGenerationInputContract(
      readFileSync(
        join(process.cwd(), 'contracts', 'sdk-generation-input.yaml'),
        'utf8'
      )
    ),
    apiCatalog: parseApiCatalogContract(
      readFileSync(
        join(process.cwd(), 'contracts', 'apis', 'catalog.yaml'),
        'utf8'
      )
    ),
    abuseChallenge: parseAbuseChallengeContract(
      readFileSync(
        join(
          process.cwd(),
          'contracts',
          'apis',
          'abuse-api',
          'challenge.yaml'
        ),
        'utf8'
      )
    ),
    creditPurchase: parseCreditPurchaseContract(
      readFileSync(
        join(
          process.cwd(),
          'contracts',
          'apis',
          'money-api',
          'credit-purchase.yaml'
        ),
        'utf8'
      )
    ),
    customerPolicyRegistry: parseCustomerPolicyRegistryContract(
      readFileSync(
        join(
          process.cwd(),
          'contracts',
          'apis',
          'core-api',
          'customer-policy-registry.yaml'
        ),
        'utf8'
      )
    ),
    accessDecision: parseAccessDecisionContract(
      readFileSync(
        join(
          process.cwd(),
          'contracts',
          'apis',
          'core-api',
          'access-decision.yaml'
        ),
        'utf8'
      )
    ),
    productLinkHandoff: parseProductLinkHandoffContract(
      readFileSync(
        join(
          process.cwd(),
          'contracts',
          'apis',
          'core-api',
          'product-link.yaml'
        ),
        'utf8'
      )
    ),
    sensitiveActionAuthorization: parseSensitiveActionAuthorizationContract(
      readFileSync(
        join(
          process.cwd(),
          'contracts',
          'apis',
          'core-api',
          'sensitive-action-authorization.yaml'
        ),
        'utf8'
      )
    ),
    oidcProductSession: parseOidcProductSessionContract(
      readFileSync(
        join(
          process.cwd(),
          'contracts',
          'apis',
          'core-api',
          'oidc-product-session.yaml'
        ),
        'utf8'
      )
    ),
    oidcClientRegistry: parseOidcClientRegistryContract(
      readFileSync(
        join(
          process.cwd(),
          'contracts',
          'apis',
          'core-api',
          'oidc-client-registry.yaml'
        ),
        'utf8'
      )
    ),
    oidcProviderRuntime: parseOidcProviderRuntimeContract(
      readFileSync(
        join(
          process.cwd(),
          'contracts',
          'apis',
          'core-api',
          'oidc-provider-runtime.yaml'
        ),
        'utf8'
      )
    ),
    calculatorCatalog: parseCalculatorCatalogContract(
      readFileSync(
        join(process.cwd(), 'contracts', 'calculators', 'catalog.yaml'),
        'utf8'
      )
    ),
    calculatorConformance: parseCalculatorConformanceContract(
      readFileSync(
        join(process.cwd(), 'contracts', 'calculators', 'conformance.yaml'),
        'utf8'
      )
    ),
    schemaBundles: [
      parseApiSchemaBundleContract(
        readFileSync(join(process.cwd(), 'contracts/apis/core-api/passkey-login.yaml'), 'utf8'),
        'contracts/apis/core-api/passkey-login.yaml'
      ),
      ...['account-settings-preferences.yaml','account-settings-preferences-update.yaml'].map(name => {
        const file=`contracts/apis/core-api/${name}`;
        return parseApiSchemaBundleContract(readFileSync(join(process.cwd(),file),'utf8'),file);
      }),
      parseApiSchemaBundleContract(
        readFileSync(
          join(
            process.cwd(),
            'contracts',
            'apis',
            'abuse-api',
            'challenge.yaml'
          ),
          'utf8'
        ),
        'contracts/apis/abuse-api/challenge.yaml'
      ),
      parseApiSchemaBundleContract(
        readFileSync(
          join(
            process.cwd(),
            'contracts',
            'apis',
            'abuse-api',
            'health.yaml'
          ),
          'utf8'
        ),
        'contracts/apis/abuse-api/health.yaml'
      ),
      parseApiSchemaBundleContract(
        readFileSync(
          join(
            process.cwd(),
            'contracts',
            'apis',
            'core-api',
            'access-decision.yaml'
          ),
          'utf8'
        ),
        'contracts/apis/core-api/access-decision.yaml'
      ),
      parseApiSchemaBundleContract(
        readFileSync(
          join(
            process.cwd(),
            'contracts',
            'apis',
            'core-api',
            'account-settings-overview.yaml'
          ),
          'utf8'
        ),
        'contracts/apis/core-api/account-settings-overview.yaml'
      ),
      parseApiSchemaBundleContract(
        readFileSync(
          join(
            process.cwd(),
            'contracts',
            'apis',
            'core-api',
            'product-link.yaml'
          ),
          'utf8'
        ),
        'contracts/apis/core-api/product-link.yaml'
      ),
      parseApiSchemaBundleContract(
        readFileSync(
          join(
            process.cwd(),
            'contracts',
            'apis',
            'core-api',
            'auth-session-consumer.yaml'
          ),
          'utf8'
        ),
        'contracts/apis/core-api/auth-session-consumer.yaml'
      ),
      parseApiSchemaBundleContract(
        readFileSync(
          join(
            process.cwd(),
            'contracts',
            'apis',
            'core-api',
            'auth-session.yaml'
          ),
          'utf8'
        ),
        'contracts/apis/core-api/auth-session.yaml'
      ),
      parseApiSchemaBundleContract(
        readFileSync(
          join(
            process.cwd(),
            'contracts',
            'apis',
            'core-api',
            'operator-session-context.yaml'
          ),
          'utf8'
        ),
        'contracts/apis/core-api/operator-session-context.yaml'
      ),
      parseApiSchemaBundleContract(
        readFileSync(
          join(process.cwd(), 'contracts', 'apis', 'core-api', 'referral.yaml'),
          'utf8'
        ),
        'contracts/apis/core-api/referral.yaml'
      ),
      parseApiSchemaBundleContract(
        readFileSync(
          join(
            process.cwd(),
            'contracts',
            'apis',
            'core-api',
            'sensitive-action-authorization.yaml'
          ),
          'utf8'
        ),
        'contracts/apis/core-api/sensitive-action-authorization.yaml'
      ),
      parseApiSchemaBundleContract(
        readFileSync(
          join(
            process.cwd(),
            'contracts',
            'apis',
            'core-api',
            'customer-policy-registry.yaml'
          ),
          'utf8'
        ),
        'contracts/apis/core-api/customer-policy-registry.yaml'
      ),
      parseApiSchemaBundleContract(
        readFileSync(
          join(
            process.cwd(),
            'contracts',
            'apis',
            'money-api',
            'referral-reward.yaml'
          ),
          'utf8'
        ),
        'contracts/apis/money-api/referral-reward.yaml'
      ),
      parseApiSchemaBundleContract(
        readFileSync(
          join(
            process.cwd(),
            'contracts',
            'apis',
            'money-api',
            'credit-purchase-read.yaml'
          ),
          'utf8'
        ),
        'contracts/apis/money-api/credit-purchase-read.yaml'
      ),
      parseApiSchemaBundleContract(
        readFileSync(
          join(
            process.cwd(),
            'contracts',
            'apis',
            'money-api',
            'credit-purchase.yaml'
          ),
          'utf8'
        ),
        'contracts/apis/money-api/credit-purchase.yaml'
      ),
      ...['product-credentials.yaml','product-credential-sessions.yaml','product-credentials-revoke.yaml','product-credentials-verify.yaml'].map(name => {
        const file=`contracts/apis/core-api/${name}`;
        return parseApiSchemaBundleContract(readFileSync(join(process.cwd(),file),'utf8'),file);
      }),
      ...['aequivell-credits.yaml','aequivell-credits-read.yaml'].map(name => {
        const file=`contracts/apis/money-api/${name}`;
        return parseApiSchemaBundleContract(readFileSync(join(process.cwd(),file),'utf8'),file);
      }),
      parseApiSchemaBundleContract(
        readFileSync(
          join(process.cwd(), 'contracts', 'apis', 'support-api', 'intake.yaml'),
          'utf8'
        ),
        'contracts/apis/support-api/intake.yaml'
      ),
      parseApiSchemaBundleContract(
        readFileSync(join(process.cwd(), 'contracts/apis/core-api/current-personal-account-scope.yaml'), 'utf8'),
        'contracts/apis/core-api/current-personal-account-scope.yaml'
      ),
      parseApiSchemaBundleContract(
        readFileSync(join(process.cwd(), 'contracts/apis/core-api/orchid-visitor-access.yaml'), 'utf8'),
        'contracts/apis/core-api/orchid-visitor-access.yaml'
      )
    ]
  };
}
