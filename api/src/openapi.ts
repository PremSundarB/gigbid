/** OpenAPI 3.1 description of the REST API, served at /api/openapi.json and rendered at /api/docs. */
const error = { $ref: '#/components/schemas/Error' };
const json = (schema: object) => ({ 'application/json': { schema } });
const errorResponse = (description: string) => ({ description, content: json(error) });
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string' } };
const bearer = [{ bearerAuth: [] }];

export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'GigBid API',
    version: '1.0.0',
    description: 'Marketplace where sellers post projects and freelancers bid. Money is in integer cents; '
      + 'times are ISO 8601 in UTC. Real-time updates: Socket.IO at /socket.io, emit "project:watch" with a '
      + 'project id, listen for "project:update" and "project:closed".',
  },
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: { type: 'string', examples: ['BIDDING_CLOSED'] },
              message: { type: 'string' },
              details: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, message: { type: 'string' } } } },
            },
          },
        },
      },
      AuthResult: {
        type: 'object',
        properties: {
          token: { type: 'string' },
          user: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, email: { type: 'string' }, role: { enum: ['SELLER', 'FREELANCER'] } } },
        },
      },
      ProjectSummary: {
        type: 'object',
        properties: {
          projectId: { type: 'string' },
          status: { enum: ['OPEN', 'CLOSED'] },
          deadline: { type: 'string', format: 'date-time' },
          bidCount: { type: 'integer' },
          lowestBidCents: { type: ['integer', 'null'] },
          winner: { type: ['object', 'null'], properties: { bidId: { type: 'string' }, freelancerId: { type: 'string' }, amountCents: { type: 'integer' } } },
        },
      },
      Project: {
        allOf: [{ $ref: '#/components/schemas/ProjectSummary' }, {
          type: 'object',
          properties: {
            title: { type: 'string' },
            requirements: { type: 'string' },
            budgetMinCents: { type: 'integer' },
            budgetMaxCents: { type: 'integer' },
            sellerId: { type: 'string' },
            createdAt: { type: 'string', format: 'date-time' },
            biddingOpen: { type: 'boolean' },
            myBid: { oneOf: [{ $ref: '#/components/schemas/Bid' }, { type: 'null' }] },
          },
        }],
      },
      Bid: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          projectId: { type: 'string' },
          freelancerId: { type: 'string' },
          amountCents: { type: 'integer' },
          message: { type: 'string' },
          placedAt: { type: 'string', format: 'date-time' },
          amountSetAt: { type: 'string', format: 'date-time', description: 'When the current amount was set; breaks ties' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      BidResult: {
        type: 'object',
        properties: { bid: { $ref: '#/components/schemas/Bid' }, project: { $ref: '#/components/schemas/ProjectSummary' } },
      },
    },
  },
  paths: {
    '/api/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Create an account (SELLER or FREELANCER)',
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            required: ['name', 'email', 'password', 'role'],
            properties: { name: { type: 'string' }, email: { type: 'string' }, password: { type: 'string', minLength: 8 }, role: { enum: ['SELLER', 'FREELANCER'] } },
          }),
        },
        responses: {
          201: { description: 'Created', content: json({ $ref: '#/components/schemas/AuthResult' }) },
          400: errorResponse('Validation failed'),
          409: errorResponse('Email already registered'),
        },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Log in and receive a JWT',
        requestBody: { required: true, content: json({ type: 'object', properties: { email: { type: 'string' }, password: { type: 'string' } } }) },
        responses: {
          200: { description: 'OK', content: json({ $ref: '#/components/schemas/AuthResult' }) },
          401: errorResponse('Invalid email or password'),
        },
      },
    },
    '/api/projects': {
      get: {
        tags: ['Projects'],
        summary: 'Browse open projects',
        parameters: [
          { name: 'minBudgetCents', in: 'query', schema: { type: 'integer' }, description: 'Projects whose budget reaches at least this' },
          { name: 'maxBudgetCents', in: 'query', schema: { type: 'integer' }, description: 'Projects whose budget starts at most at this' },
          { name: 'sort', in: 'query', schema: { enum: ['deadline', 'newest', 'budget'], default: 'deadline' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
        ],
        responses: {
          200: {
            description: 'A page of projects',
            content: json({ type: 'object', properties: { items: { type: 'array', items: { $ref: '#/components/schemas/Project' } }, page: { type: 'integer' }, limit: { type: 'integer' }, total: { type: 'integer' } } }),
          },
          400: errorResponse('Invalid query'),
        },
      },
      post: {
        tags: ['Projects'],
        summary: 'Post a project (SELLER)',
        security: bearer,
        requestBody: {
          required: true,
          content: json({
            type: 'object',
            required: ['title', 'requirements', 'budgetMinCents', 'budgetMaxCents', 'deadline'],
            properties: {
              title: { type: 'string' },
              requirements: { type: 'string' },
              budgetMinCents: { type: 'integer' },
              budgetMaxCents: { type: 'integer' },
              deadline: { type: 'string', format: 'date-time', description: 'Must include a timezone offset; stored as UTC' },
            },
          }),
        },
        responses: {
          201: { description: 'Created', content: json({ $ref: '#/components/schemas/Project' }) },
          400: errorResponse('Validation failed'),
          401: errorResponse('Not signed in'),
          403: errorResponse('Not a seller'),
        },
      },
    },
    '/api/projects/{id}': {
      get: {
        tags: ['Projects'],
        summary: 'Project details; a signed-in freelancer also gets myBid',
        parameters: [idParam],
        responses: { 200: { description: 'OK', content: json({ $ref: '#/components/schemas/Project' }) }, 404: errorResponse('Not found') },
      },
    },
    '/api/projects/{id}/bids': {
      get: {
        tags: ['Projects'],
        summary: 'All bids, lowest first (project owner only)',
        security: bearer,
        parameters: [idParam],
        responses: {
          200: { description: 'OK', content: json({ type: 'array', items: { $ref: '#/components/schemas/Bid' } }) },
          403: errorResponse('Not the owner'),
          404: errorResponse('Not found'),
        },
      },
    },
    '/api/bids': {
      post: {
        tags: ['Bids'],
        summary: 'Place a bid (FREELANCER). Idempotent per Idempotency-Key; rate limited per user.',
        security: bearer,
        parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 100 } }],
        requestBody: {
          required: true,
          content: json({ type: 'object', required: ['projectId', 'amountCents'], properties: { projectId: { type: 'string' }, amountCents: { type: 'integer' }, message: { type: 'string' } } }),
        },
        responses: {
          201: { description: 'Accepted (a retry with the same key returns the same body with header Idempotent-Replayed: true)', content: json({ $ref: '#/components/schemas/BidResult' }) },
          400: errorResponse('Validation failed or missing Idempotency-Key'),
          403: errorResponse('Not a freelancer, or own project'),
          404: errorResponse('Project not found'),
          409: errorResponse('BIDDING_CLOSED, BID_EXISTS or REQUEST_IN_PROGRESS'),
          422: errorResponse('BID_ABOVE_BUDGET or IDEMPOTENCY_KEY_REUSED'),
          429: errorResponse('Rate limited'),
        },
      },
    },
    '/api/bids/{id}': {
      patch: {
        tags: ['Bids'],
        summary: 'Update your own bid before the deadline',
        security: bearer,
        parameters: [idParam],
        requestBody: { required: true, content: json({ type: 'object', required: ['amountCents'], properties: { amountCents: { type: 'integer' }, message: { type: 'string' } } }) },
        responses: {
          200: { description: 'Updated', content: json({ $ref: '#/components/schemas/BidResult' }) },
          404: errorResponse('Bid not found or not yours'),
          409: errorResponse('BIDDING_CLOSED'),
          429: errorResponse('Rate limited'),
        },
      },
    },
    '/api/bids/mine': {
      get: {
        tags: ['Bids'],
        summary: 'Your bids with each project summary (FREELANCER)',
        security: bearer,
        responses: { 200: { description: 'OK' } },
      },
    },
  },
};
