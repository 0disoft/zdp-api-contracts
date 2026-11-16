import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { parse } from 'yaml';
import type {
  ApiContractDiagnostic,
  ApiSchemaBundleContract,
  ApiSchemaDefinition
} from '../api-contracts/types.js';

const DECLARED_PROPERTY_TYPES = [
  'string',
  'integer',
  'number',
  'boolean',
  'array',
  'object'
] as const;
const PROPERTY_KEYS = [
  'type',
  'format',
  'enum',
  'nullable',
  'items',
  'properties',
  'required',
  'additional_properties'
] as const;

export type ApiDeclaredSchemaPropertyType =
  (typeof DECLARED_PROPERTY_TYPES)[number];
export type ApiSchemaPropertyType = ApiDeclaredSchemaPropertyType | 'unknown';
export type ApiSchemaEnumValue = string | number | boolean | null;

export interface ApiTypedSchemaProperty {
  readonly type: ApiSchemaPropertyType;
  readonly format: string | null;
  readonly enumValues: readonly ApiSchemaEnumValue[];
  readonly nullable: boolean;
  readonly items: ApiTypedSchemaProperty | null;
  readonly properties: Readonly<Record<string, ApiTypedSchemaProperty>>;
  readonly requiredProperties: readonly string[];
  readonly additionalProperties: boolean;
}

export interface ApiTypedSchemaDefinition {
  readonly schemaRef: string;
  readonly schemaId: string;
  readonly typed: boolean;
  readonly properties: Readonly<Record<string, ApiTypedSchemaProperty>>;
}

export interface ApiTypedSchemaRegistry {
  readonly schemas: Readonly<Record<string, ApiTypedSchemaDefinition>>;
  readonly typedSchemaRefs: readonly string[];
  readonly untypedSchemaRefs: readonly string[];
}

export interface ApiTypedSchemaRegistryResult {
  readonly ok: boolean;
  readonly registry: ApiTypedSchemaRegistry | null;
  readonly diagnostics: readonly ApiContractDiagnostic[];
}

export interface ApiTypedSchemaBundleParseResult {
  readonly schemas: readonly ApiTypedSchemaDefinition[];
  readonly diagnostics: readonly ApiContractDiagnostic[];
}

/**
 * Reads opt-in `properties` metadata without breaking legacy field-list
 * contracts. Missing properties remain visible as explicitly untyped models.
 */
export async function loadTypedSchemaRegistry(
  root: string,
  bundles: readonly ApiSchemaBundleContract[]
): Promise<ApiTypedSchemaRegistryResult> {
  const resolvedRoot = resolve(root);
  const results = await Promise.all(
    bundles.map(async (bundle): Promise<ApiTypedSchemaBundleParseResult> => {
      const resolvedFile = resolve(root, bundle.file);
      const relativeFile = relative(resolvedRoot, resolvedFile);
      if (
        relativeFile === '..' ||
        relativeFile.startsWith(`..${sep}`) ||
        isAbsolute(relativeFile) || relativeFile.length === 0
      ) {
        return failedBundle(
          bundle.file,
          'API_TYPED_SCHEMA_PATH_ESCAPE',
          'schema_bundle',
          `Typed schema source \`${bundle.file}\` must remain under the package root.`
        );
      }

      try {
        const realRoot = await realpath(resolvedRoot);
        const realFile = await realpath(resolvedFile);
        const realRelativeFile = relative(realRoot, realFile);
        if (realRelativeFile === '..' || realRelativeFile.startsWith(`..${sep}`) ||
            isAbsolute(realRelativeFile) || realRelativeFile.length === 0) {
          return failedBundle(
            bundle.file, 'API_TYPED_SCHEMA_PATH_ESCAPE', 'schema_bundle',
            `Typed schema source \`${bundle.file}\` must resolve within the package root.`
          );
        }
        return parseTypedSchemaBundle(
          await readFile(realFile, 'utf8'),
          bundle
        );
      } catch (error) {
        return failedBundle(
          bundle.file,
          'API_TYPED_SCHEMA_READ_FAILED',
          'schema_bundle',
          error instanceof Error ? error.message : String(error)
        );
      }
    })
  );

  const diagnostics = results.flatMap((result) => result.diagnostics);
  if (diagnostics.length > 0) {
    return { ok: false, registry: null, diagnostics };
  }

  const entries = results
    .flatMap((result) => result.schemas)
    .map((schema) => [schema.schemaRef, schema] as const)
    .sort(([left], [right]) => left.localeCompare(right));

  return {
    ok: true,
    registry: {
      schemas: Object.fromEntries(entries),
      typedSchemaRefs: entries
        .filter(([, schema]) => schema.typed)
        .map(([schemaRef]) => schemaRef),
      untypedSchemaRefs: entries
        .filter(([, schema]) => !schema.typed)
        .map(([schemaRef]) => schemaRef)
    },
    diagnostics: []
  };
}

export function parseTypedSchemaBundle(
  source: string,
  bundle: ApiSchemaBundleContract
): ApiTypedSchemaBundleParseResult {
  let parsed: unknown;
  try {
    parsed = parse(source) as unknown;
  } catch (error) {
    return failedBundle(
      bundle.file,
      'API_TYPED_SCHEMA_YAML_INVALID',
      'schema_bundle',
      error instanceof Error ? error.message : String(error)
    );
  }

  if (!isRecord(parsed)) {
    return failedBundle(
      bundle.file,
      'API_TYPED_SCHEMA_BUNDLE_INVALID',
      'schema_bundle',
      'Schema bundle YAML must parse to an object.'
    );
  }
  const rawBundle = parsed.schema_bundle;
  if (!isRecord(rawBundle) || !Array.isArray(rawBundle.schemas)) {
    return failedBundle(
      bundle.file,
      'API_TYPED_SCHEMA_BUNDLE_INVALID',
      'schema_bundle.schemas',
      'Schema bundle must declare a schemas array.'
    );
  }

  const diagnostics: ApiContractDiagnostic[] = [];
  const rawSchemasById = new Map<string, Record<string, unknown>>();
  for (const [index, rawSchema] of rawBundle.schemas.entries()) {
    if (!isRecord(rawSchema) || typeof rawSchema.id !== 'string') {
      diagnostics.push(
        diagnostic(
          'API_TYPED_SCHEMA_DEFINITION_INVALID',
          bundle.file,
          `schema_bundle.schemas[${index}]`,
          'Typed schema metadata requires a string schema id.'
        )
      );
      continue;
    }
    if (rawSchemasById.has(rawSchema.id)) {
      diagnostics.push(
        diagnostic(
          'API_TYPED_SCHEMA_ID_DUPLICATE',
          bundle.file,
          `schema_bundle.schemas[${index}].id`,
          `Schema id \`${rawSchema.id}\` is duplicated.`
        )
      );
      continue;
    }
    rawSchemasById.set(rawSchema.id, rawSchema);
  }

  const schemas = bundle.schemas.map((schema) => {
    const rawSchema = rawSchemasById.get(schema.id);
    if (rawSchema === undefined) {
      diagnostics.push(
        diagnostic(
          'API_TYPED_SCHEMA_DEFINITION_MISSING',
          bundle.file,
          `schema_bundle.schemas[${schema.id}]`,
          `Parsed schema \`${schema.id}\` is missing from its source bundle.`
        )
      );
      return buildLegacySchema(bundle, schema);
    }
    return parseSchemaDefinition(bundle, schema, rawSchema, diagnostics);
  });

  return { schemas, diagnostics };
}

function parseSchemaDefinition(
  bundle: ApiSchemaBundleContract,
  schema: ApiSchemaDefinition,
  rawSchema: Record<string, unknown>,
  diagnostics: ApiContractDiagnostic[]
): ApiTypedSchemaDefinition {
  const propertiesValue = rawSchema.properties;
  if (propertiesValue === undefined) {
    return buildLegacySchema(bundle, schema);
  }

  const path = `schema_bundle.schemas[${schema.id}].properties`;
  if (!isRecord(propertiesValue)) {
    diagnostics.push(
      diagnostic(
        'API_TYPED_SCHEMA_PROPERTIES_INVALID',
        bundle.file,
        path,
        'Typed schema properties must be an object keyed by field name.'
      )
    );
    return buildLegacySchema(bundle, schema);
  }

  const declaredFields = unique([
    ...schema.requiredFields,
    ...schema.optionalFields
  ]);
  for (const secretField of [...schema.secretFields, ...(schema.conditionalSecretFields ?? [])]) {
    if (!declaredFields.includes(secretField)) {
      diagnostics.push(
        diagnostic(
          'API_TYPED_SCHEMA_SECRET_FIELD_UNDECLARED',
          bundle.file,
          `schema_bundle.schemas[${schema.id}].secret_fields`,
          `Secret field \`${secretField}\` must also be required or optional.`
        )
      );
    }
  }

  const propertyNames = Object.keys(propertiesValue);
  for (const field of declaredFields) {
    if (!Object.hasOwn(propertiesValue, field)) {
      diagnostics.push(
        diagnostic(
          'API_TYPED_SCHEMA_PROPERTY_MISSING',
          bundle.file,
          path,
          `Typed schema \`${schema.id}\` must define property \`${field}\`.`
        )
      );
    }
  }
  for (const field of propertyNames) {
    if (!declaredFields.includes(field)) {
      diagnostics.push(
        diagnostic(
          'API_TYPED_SCHEMA_PROPERTY_UNDECLARED',
          bundle.file,
          `${path}.${field}`,
          `Typed property \`${field}\` must be listed in required_fields or optional_fields.`
        )
      );
    }
  }

  return {
    schemaRef: `${bundle.file}#${schema.id}`,
    schemaId: schema.id,
    typed: true,
    properties: Object.fromEntries(
      propertyNames
        .sort((left, right) => left.localeCompare(right))
        .map((field) => [
          field,
          parseProperty(
            propertiesValue[field],
            bundle.file,
            `${path}.${field}`,
            diagnostics
          )
        ])
    )
  };
}

function parseProperty(
  value: unknown,
  file: string,
  path: string,
  diagnostics: ApiContractDiagnostic[],
  ancestors = new WeakSet<object>(),
  depth = 0
): ApiTypedSchemaProperty {
  if (depth > 64 || (isRecord(value) && ancestors.has(value))) {
    diagnostics.push(diagnostic(
      depth > 64 ? 'API_TYPED_SCHEMA_DEPTH_EXCEEDED' : 'API_TYPED_SCHEMA_CYCLE',
      file, path, 'Typed schema properties must be acyclic and at most 64 levels deep.'
    ));
    return unknownProperty();
  }
  if (isRecord(value)) ancestors.add(value);
  try {
    return parsePropertyValue(value, file, path, diagnostics, ancestors, depth);
  } finally {
    if (isRecord(value)) ancestors.delete(value);
  }
}

function parsePropertyValue(
  value: unknown,
  file: string,
  path: string,
  diagnostics: ApiContractDiagnostic[],
  ancestors: WeakSet<object>,
  depth: number
): ApiTypedSchemaProperty {
  if (!isRecord(value)) {
    diagnostics.push(
      diagnostic(
        'API_TYPED_SCHEMA_PROPERTY_INVALID',
        file,
        path,
        'Schema property must be an object.'
      )
    );
    return unknownProperty();
  }
  for (const key of Object.keys(value)) {
    if (!PROPERTY_KEYS.includes(key as (typeof PROPERTY_KEYS)[number])) {
      diagnostics.push(
        diagnostic(
          'API_TYPED_SCHEMA_PROPERTY_KEY_UNKNOWN',
          file,
          `${path}.${key}`,
          `Schema property must not declare unknown key \`${key}\`.`
        )
      );
    }
  }

  const type = readDeclaredType(value.type, file, `${path}.type`, diagnostics);
  if (type === null) {
    return unknownProperty();
  }
  const format = readOptionalString(value.format, file, `${path}.format`, diagnostics);
  if (
    format !== null &&
    !['string', 'integer', 'number'].includes(type)
  ) {
    diagnostics.push(
      diagnostic(
        'API_TYPED_SCHEMA_FORMAT_TYPE_INVALID',
        file,
        `${path}.format`,
        'format is only valid for string, integer, or number properties.'
      )
    );
  }
  const nullable = readOptionalBoolean(
    value.nullable,
    false,
    file,
    `${path}.nullable`,
    diagnostics
  );
  const enumValues = parseEnumValues(
    value.enum,
    type,
    nullable,
    file,
    `${path}.enum`,
    diagnostics
  );

  let items: ApiTypedSchemaProperty | null = null;
  if (type === 'array') {
    if (!Object.hasOwn(value, 'items')) {
      diagnostics.push(
        diagnostic(
          'API_TYPED_SCHEMA_ARRAY_ITEMS_MISSING',
          file,
          `${path}.items`,
          'Array schema property must declare items.'
        )
      );
      items = unknownProperty();
    } else {
      items = parseProperty(value.items, file, `${path}.items`, diagnostics, ancestors, depth + 1);
    }
  } else if (Object.hasOwn(value, 'items')) {
    diagnostics.push(
      diagnostic(
        'API_TYPED_SCHEMA_ITEMS_FORBIDDEN',
        file,
        `${path}.items`,
        'Only array schema properties may declare items.'
      )
    );
  }

  let properties: Readonly<Record<string, ApiTypedSchemaProperty>> = {};
  let requiredProperties: readonly string[] = [];
  let additionalProperties = false;
  if (type === 'object') {
    properties = parseNestedProperties(
      value.properties,
      file,
      `${path}.properties`,
      diagnostics,
      ancestors,
      depth
    );
    requiredProperties = readOptionalStringList(
      value.required,
      file,
      `${path}.required`,
      diagnostics
    );
    for (const field of requiredProperties) {
      if (!Object.hasOwn(properties, field)) {
        diagnostics.push(
          diagnostic(
            'API_TYPED_SCHEMA_OBJECT_REQUIRED_FIELD_MISSING',
            file,
            `${path}.required`,
            `Object required field \`${field}\` must exist in properties.`
          )
        );
      }
    }
    additionalProperties = readOptionalBoolean(
      value.additional_properties,
      false,
      file,
      `${path}.additional_properties`,
      diagnostics
    );
  } else {
    for (const key of ['properties', 'required', 'additional_properties'] as const) {
      if (Object.hasOwn(value, key)) {
        diagnostics.push(
          diagnostic(
            'API_TYPED_SCHEMA_OBJECT_KEY_FORBIDDEN',
            file,
            `${path}.${key}`,
            `Only object schema properties may declare ${key}.`
          )
        );
      }
    }
  }

  return {
    type,
    format,
    enumValues,
    nullable,
    items,
    properties,
    requiredProperties,
    additionalProperties
  };
}

function parseNestedProperties(
  value: unknown,
  file: string,
  path: string,
  diagnostics: ApiContractDiagnostic[],
  ancestors: WeakSet<object>,
  depth: number
): Readonly<Record<string, ApiTypedSchemaProperty>> {
  if (value === undefined) {
    return {};
  }
  if (!isRecord(value)) {
    diagnostics.push(
      diagnostic(
        'API_TYPED_SCHEMA_OBJECT_PROPERTIES_INVALID',
        file,
        path,
        'Object properties must be an object when set.'
      )
    );
    return {};
  }
  return Object.fromEntries(
    Object.keys(value)
      .sort((left, right) => left.localeCompare(right))
      .map((field) => [
        field,
        parseProperty(value[field], file, `${path}.${field}`, diagnostics, ancestors, depth + 1)
      ])
  );
}

function parseEnumValues(
  value: unknown,
  type: ApiDeclaredSchemaPropertyType,
  nullable: boolean,
  file: string,
  path: string,
  diagnostics: ApiContractDiagnostic[]
): readonly ApiSchemaEnumValue[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || value.length === 0) {
    diagnostics.push(
      diagnostic(
        'API_TYPED_SCHEMA_ENUM_INVALID',
        file,
        path,
        'enum must be a non-empty scalar array.'
      )
    );
    return [];
  }
  if (type === 'array' || type === 'object') {
    diagnostics.push(
      diagnostic(
        'API_TYPED_SCHEMA_ENUM_TYPE_INVALID',
        file,
        path,
        'enum is only supported for scalar properties.'
      )
    );
    return [];
  }

  const values: ApiSchemaEnumValue[] = [];
  for (const item of value) {
    if (!isEnumValue(item) || !enumMatchesType(item, type, nullable)) {
      diagnostics.push(
        diagnostic(
          'API_TYPED_SCHEMA_ENUM_VALUE_INVALID',
          file,
          path,
          `enum value \`${String(item)}\` does not match ${type}${nullable ? ' or null' : ''}.`
        )
      );
      continue;
    }
    if (!values.some((existing) => Object.is(existing, item))) {
      values.push(item);
    }
  }
  return values;
}

function enumMatchesType(
  value: ApiSchemaEnumValue,
  type: ApiDeclaredSchemaPropertyType,
  nullable: boolean
): boolean {
  if (value === null) {
    return nullable;
  }
  if (type === 'string') {
    return typeof value === 'string';
  }
  if (type === 'integer') {
    return typeof value === 'number' && Number.isInteger(value);
  }
  if (type === 'number') {
    return typeof value === 'number' && Number.isFinite(value);
  }
  return type === 'boolean' && typeof value === 'boolean';
}

function buildLegacySchema(
  bundle: ApiSchemaBundleContract,
  schema: ApiSchemaDefinition
): ApiTypedSchemaDefinition {
  const fields = unique([
    ...schema.requiredFields,
    ...schema.optionalFields
  ]).sort((left, right) => left.localeCompare(right));
  return {
    schemaRef: `${bundle.file}#${schema.id}`,
    schemaId: schema.id,
    typed: false,
    properties: Object.fromEntries(
      fields.map((field) => [field, unknownProperty()])
    )
  };
}

function unknownProperty(): ApiTypedSchemaProperty {
  return {
    type: 'unknown',
    format: null,
    enumValues: [],
    nullable: false,
    items: null,
    properties: {},
    requiredProperties: [],
    additionalProperties: true
  };
}

function readDeclaredType(
  value: unknown,
  file: string,
  path: string,
  diagnostics: ApiContractDiagnostic[]
): ApiDeclaredSchemaPropertyType | null {
  if (
    typeof value === 'string' &&
    DECLARED_PROPERTY_TYPES.includes(
      value as ApiDeclaredSchemaPropertyType
    )
  ) {
    return value as ApiDeclaredSchemaPropertyType;
  }
  diagnostics.push(
    diagnostic(
      'API_TYPED_SCHEMA_PROPERTY_TYPE_INVALID',
      file,
      path,
      `Schema property type must be one of ${DECLARED_PROPERTY_TYPES.join(', ')}.`
    )
  );
  return null;
}

function readOptionalString(
  value: unknown,
  file: string,
  path: string,
  diagnostics: ApiContractDiagnostic[]
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    return value;
  }
  diagnostics.push(
    diagnostic(
      'API_TYPED_SCHEMA_STRING_INVALID',
      file,
      path,
      'Expected a non-empty string when set.'
    )
  );
  return null;
}

function readOptionalBoolean(
  value: unknown,
  fallback: boolean,
  file: string,
  path: string,
  diagnostics: ApiContractDiagnostic[]
): boolean {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  diagnostics.push(
    diagnostic(
      'API_TYPED_SCHEMA_BOOLEAN_INVALID',
      file,
      path,
      'Expected a boolean when set.'
    )
  );
  return fallback;
}

function readOptionalStringList(
  value: unknown,
  file: string,
  path: string,
  diagnostics: ApiContractDiagnostic[]
): readonly string[] {
  if (value === undefined) {
    return [];
  }
  if (
    Array.isArray(value) &&
    value.every(
      (item) => typeof item === 'string' && item.trim().length > 0
    )
  ) {
    return unique(value);
  }
  diagnostics.push(
    diagnostic(
      'API_TYPED_SCHEMA_STRING_LIST_INVALID',
      file,
      path,
      'Expected a string array when set.'
    )
  );
  return [];
}

function failedBundle(
  file: string,
  code: string,
  path: string,
  message: string
): ApiTypedSchemaBundleParseResult {
  return { schemas: [], diagnostics: [diagnostic(code, file, path, message)] };
}

function diagnostic(
  code: string,
  file: string,
  path: string,
  message: string
): ApiContractDiagnostic {
  return { code, file, path, message };
}

function isEnumValue(value: unknown): value is ApiSchemaEnumValue {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unique<T>(values: readonly T[]): T[] {
  return Array.from(new Set(values));
}
