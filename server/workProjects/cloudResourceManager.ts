/**
 * Cloud resource planning for Work Mode.
 *
 * This module intentionally never provisions anything. It produces a reviewable
 * plan, least-privilege IAM documents, and a precise list of blockers. Actual
 * creation would require provider SDKs, configured credentials, and explicit
 * user confirmation; claiming otherwise would be dishonest.
 */

export interface PlannedCloudResource {
  id: string;
  service: string;
  type: string;
  nameSuggestion: string;
  purpose: string;
  billable: boolean;
  destructive: false;
  requiresConfirmation: true;
  provisioned: false;
  status: 'planned' | 'blocked';
}

export interface CloudPlan {
  provider: 'aws' | 'firebase' | 'supabase' | 'generic';
  resources: PlannedCloudResource[];
  configurationFiles: Array<{ path: string; content: string; description: string }>;
  iamPolicy: Record<string, unknown> | null;
  blockers: string[];
  requiresConfirmation: true;
  provisioned: false;
  estimatedCost: null;
  costNote: string;
  notes: string[];
}

function hasAwsCredentials(): boolean {
  return Boolean(
    (process.env.AWS_ACCESS_KEY_ID || '').trim() &&
      (process.env.AWS_SECRET_ACCESS_KEY || '').trim() &&
      (process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || '').trim(),
  );
}

function slug(value: string): string {
  return (
    String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'deku-project'
  );
}

function awsPolicy(bucket: string): Record<string, unknown> {
  return {
    Version: '2012-10-17',
    Statement: [
      {
        Sid: 'DekuAppObjectAccess',
        Effect: 'Allow',
        Action: ['s3:GetObject', 's3:PutObject'],
        Resource: [`arn:aws:s3:::${bucket}/app/*`],
      },
      {
        Sid: 'DekuAppListBucket',
        Effect: 'Allow',
        Action: ['s3:ListBucket'],
        Resource: [`arn:aws:s3:::${bucket}`],
        Condition: { StringLike: { 's3:prefix': ['app/*'] } },
      },
      {
        Sid: 'DekuLambdaLogs',
        Effect: 'Allow',
        Action: ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents'],
        Resource: ['arn:aws:logs:*:*:log-group:/aws/lambda/deku-*'],
      },
    ],
  };
}

export function planCloudResources(input: { prompt: string; title?: string; confirmed?: boolean }): CloudPlan {
  const prompt = String(input.prompt || '').toLowerCase();
  const provider: CloudPlan['provider'] = /\baws\b|\bs3\b|\blambda\b|\bdynamodb\b|\brds\b/.test(prompt)
    ? 'aws'
    : /\bfirebase\b/.test(prompt)
      ? 'firebase'
      : /\bsupabase\b/.test(prompt)
        ? 'supabase'
        : 'generic';

  const base = slug(input.title || input.prompt || 'deku-project');
  const bucket = `${base}-assets`;
  const blockers: string[] = [];

  if (provider === 'aws') {
    if (!hasAwsCredentials()) {
      blockers.push('AWS credentials are not configured (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION).');
    }
    if (!input.confirmed) {
      blockers.push('Explicit user confirmation is required before creating any billable AWS resource.');
    }
  }
  if (provider === 'firebase') {
    blockers.push('Firebase resources must be created in your Firebase project; no project credentials are configured here.');
    blockers.push('Explicit user confirmation is required before enabling billable Firebase services.');
  }
  if (provider === 'supabase') {
    blockers.push('Supabase resources must be created in your Supabase organization; no project credentials are configured here.');
    blockers.push('Explicit user confirmation is required before enabling billable Supabase services.');
  }

  const resources: PlannedCloudResource[] =
    provider === 'firebase'
      ? [
          {
            id: 'firebase-auth',
            service: 'Firebase Authentication',
            type: 'Managed auth',
            nameSuggestion: `${base}-auth`,
            purpose: 'Email/social sign-in for the generated app.',
            billable: true,
            destructive: false,
            requiresConfirmation: true,
            provisioned: false,
            status: 'blocked',
          },
          {
            id: 'firestore',
            service: 'Cloud Firestore',
            type: 'Document database',
            nameSuggestion: `${base}-db`,
            purpose: 'Persist app data with security rules.',
            billable: true,
            destructive: false,
            requiresConfirmation: true,
            provisioned: false,
            status: 'blocked',
          },
        ]
      : provider === 'supabase'
        ? [
            {
              id: 'supabase-postgres',
              service: 'Supabase',
              type: 'PostgreSQL database',
              nameSuggestion: `${base}-db`,
              purpose: 'Relational data with row-level security.',
              billable: true,
              destructive: false,
              requiresConfirmation: true,
              provisioned: false,
              status: 'blocked',
            },
            {
              id: 'supabase-auth',
              service: 'Supabase Auth',
              type: 'Managed auth',
              nameSuggestion: `${base}-auth`,
              purpose: 'User authentication for the generated app.',
              billable: true,
              destructive: false,
              requiresConfirmation: true,
              provisioned: false,
              status: 'blocked',
            },
          ]
        : provider === 'aws'
      ? [
          {
            id: 's3-assets',
            service: 'Amazon S3',
            type: 'Object storage bucket',
            nameSuggestion: bucket,
            purpose: 'Store user uploads and generated assets.',
            billable: true,
            destructive: false,
            requiresConfirmation: true,
            provisioned: false,
            status: hasAwsCredentials() ? 'planned' : 'blocked',
          },
          {
            id: 'lambda-api',
            service: 'AWS Lambda',
            type: 'Serverless function',
            nameSuggestion: `${base}-api`,
            purpose: 'Handle API routes without a persistent server.',
            billable: true,
            destructive: false,
            requiresConfirmation: true,
            provisioned: false,
            status: hasAwsCredentials() ? 'planned' : 'blocked',
          },
          {
            id: 'api-gateway',
            service: 'Amazon API Gateway',
            type: 'HTTP API',
            nameSuggestion: `${base}-http-api`,
            purpose: 'Expose the Lambda function over HTTPS.',
            billable: true,
            destructive: false,
            requiresConfirmation: true,
            provisioned: false,
            status: hasAwsCredentials() ? 'planned' : 'blocked',
          },
        ]
      : [];

  const configurationFiles: CloudPlan['configurationFiles'] = [];
  if (provider === 'aws') {
    configurationFiles.push(
      {
        path: 'infra/iam-policy.json',
        content: JSON.stringify(awsPolicy(bucket), null, 2),
        description: 'Least-privilege IAM policy scoped to the app prefix and Lambda logs.',
      },
      {
        path: '.env.example',
        content: `# Placeholders only.
AWS_REGION=
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
S3_BUCKET=${bucket}
`,
        description: 'AWS environment variable names; real values stay server-side.',
      },
      {
        path: 'infra/README.md',
        content: `# AWS infrastructure plan

Nothing here is provisioned.

1. Review \`iam-policy.json\` and attach it only to a dedicated role.
2. Create the S3 bucket \`${bucket}\` with public access blocked.
3. Create the Lambda function \`${base}-api\` in your region.
4. Attach an API Gateway HTTP API to the function.
5. Configure secrets in your deployment platform, never in git.
6. Confirm costs in the AWS console before creating billable resources.
`,
        description: 'Review checklist; no resources are created by Deku.',
      },
    );
  }

  return {
    provider,
    resources,
    configurationFiles,
    iamPolicy: provider === 'aws' ? awsPolicy(bucket) : null,
    blockers,
    requiresConfirmation: true,
    provisioned: false,
    estimatedCost: null,
    costNote:
      'No reliable estimate is available without an account, region and usage profile. Confirm pricing in the provider console before creating billable resources.',
    notes: [
      'This is a plan only; no cloud API was called.',
      'Least-privilege policies are suggestions and must be reviewed.',
      'Destructive operations are excluded.',
    ],
  };
}
