import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const SNAKE_CASE_REGEX = /^[a-z][a-z0-9_]*$/;
const ALLOWED_NON_S_PLURAL_COLLECTIONS = new Set(['domain_event_outbox']);
const OPAQUE_MAP_FIELDS = new Set(['custom_fields', 'metadata', 'config']);

function getDecoratorName(decorator) {
  const expr = decorator.expression;
  if (ts.isCallExpression(expr) && ts.isIdentifier(expr.expression)) {
    return expr.expression.text;
  }
  if (ts.isIdentifier(expr)) {
    return expr.text;
  }
  return null;
}

function getPropertyKeyName(prop) {
  if (!prop.name) {
    return null;
  }
  if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) {
    return prop.name.text;
  }
  return null;
}

function getObjectLiteralProperty(obj, key) {
  for (const prop of obj.properties) {
    if (ts.isPropertyAssignment(prop) && getPropertyKeyName(prop) === key) {
      return prop.initializer;
    }
  }
  return undefined;
}

function isPluralSnakeCase(name) {
  if (!SNAKE_CASE_REGEX.test(name)) {
    return false;
  }
  if (ALLOWED_NON_S_PLURAL_COLLECTIONS.has(name)) {
    return true;
  }
  return name.endsWith('s');
}

/**
 * Validates Mongoose @Schema / @Prop naming conventions per docs/04-conventions.md §2.3.
 * @param {string} sourceText
 * @param {string} filePath
 * @returns {Array<{ file: string; line: number; message: string }>}
 */
export function checkSchemaSource(sourceText, filePath) {
  const sourceFile = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true);
  const errors = [];

  const report = (node, message) => {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    errors.push({ file: filePath, line: line + 1, message });
  };

  function validateSchemaDecorator(classNode, decorator) {
    const expr = decorator.expression;
    if (!ts.isCallExpression(expr) || expr.arguments.length === 0) {
      report(
        decorator,
        `Class "${classNode.name?.text ?? 'anonymous'}" @Schema() must specify options (collection, timestamps, versionKey).`,
      );
      return;
    }

    const firstArg = expr.arguments[0];
    if (!firstArg || !ts.isObjectLiteralExpression(firstArg)) {
      report(decorator, '@Schema() argument must be an object literal.');
      return;
    }

    // Embedded sub-schemas (`_id: false`) do not define their own MongoDB collection.
    const idOption = getObjectLiteralProperty(firstArg, '_id');
    const isSubSchema = idOption && idOption.kind === ts.SyntaxKind.FalseKeyword;
    if (isSubSchema) {
      return;
    }

    const collectionProp = getObjectLiteralProperty(firstArg, 'collection');
    if (!collectionProp || !ts.isStringLiteral(collectionProp)) {
      report(decorator, '@Schema() must declare a string literal `collection` name.');
    } else if (!isPluralSnakeCase(collectionProp.text)) {
      report(
        collectionProp,
        `Collection "${collectionProp.text}" must be snake_case plural (e.g. "ticket_messages").`,
      );
    }

    const versionKeyProp = getObjectLiteralProperty(firstArg, 'versionKey');
    if (
      !versionKeyProp ||
      !ts.isStringLiteral(versionKeyProp) ||
      versionKeyProp.text !== 'version'
    ) {
      report(decorator, "@Schema() must set `versionKey: 'version'`.");
    }

    const timestampsProp = getObjectLiteralProperty(firstArg, 'timestamps');
    if (!timestampsProp || !ts.isObjectLiteralExpression(timestampsProp)) {
      report(
        decorator,
        "@Schema() must map `timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }` (or `updatedAt: false` for immutable collections).",
      );
    } else {
      const createdAtProp = getObjectLiteralProperty(timestampsProp, 'createdAt');
      const updatedAtProp = getObjectLiteralProperty(timestampsProp, 'updatedAt');
      if (
        !createdAtProp ||
        !ts.isStringLiteral(createdAtProp) ||
        createdAtProp.text !== 'created_at'
      ) {
        report(timestampsProp, "timestamps.createdAt must be mapped to 'created_at'.");
      }
      const isValidUpdatedAt =
        updatedAtProp &&
        (updatedAtProp.kind === ts.SyntaxKind.FalseKeyword ||
          (ts.isStringLiteral(updatedAtProp) && updatedAtProp.text === 'updated_at'));
      if (!isValidUpdatedAt) {
        report(timestampsProp, "timestamps.updatedAt must be mapped to 'updated_at' or false.");
      }
    }
  }

  function visit(node) {
    if (ts.isClassDeclaration(node)) {
      const decorators = ts.canHaveDecorators(node) ? ts.getDecorators(node) : undefined;
      const schemaDecorator = decorators?.find((d) => getDecoratorName(d) === 'Schema');
      if (schemaDecorator) {
        validateSchemaDecorator(node, schemaDecorator);

        for (const member of node.members) {
          if (!ts.isPropertyDeclaration(member)) {
            continue;
          }
          const propDecorators = ts.canHaveDecorators(member)
            ? ts.getDecorators(member)
            : undefined;
          const hasProp = propDecorators?.some((d) => getDecoratorName(d) === 'Prop');
          if (!hasProp) {
            continue;
          }
          const fieldName = getPropertyKeyName(member);
          if (!fieldName || fieldName === '_id') {
            continue;
          }
          if (OPAQUE_MAP_FIELDS.has(fieldName)) {
            continue;
          }
          if (!SNAKE_CASE_REGEX.test(fieldName)) {
            report(
              member,
              `Schema field "${fieldName}" must be snake_case (docs/04-conventions.md §2.3).`,
            );
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return errors;
}

function collectSchemaFiles(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.next') {
      continue;
    }
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      collectSchemaFiles(full, out);
    } else if (entry.endsWith('.schema.ts')) {
      out.push(full);
    }
  }
  return out;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const targetDir = resolve(process.argv[2] ?? join(process.cwd(), 'apps/api/src'));
  const files = collectSchemaFiles(targetDir);
  const allErrors = [];
  for (const file of files) {
    const content = readFileSync(file, 'utf8');
    allErrors.push(...checkSchemaSource(content, file));
  }
  if (allErrors.length > 0) {
    for (const err of allErrors) {
      process.stderr.write(`${err.file}:${err.line} - ${err.message}\n`);
    }
    process.exit(1);
  }
  process.stdout.write(`Schema naming check passed (${files.length} schema files checked).\n`);
}
