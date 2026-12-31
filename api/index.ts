// The site's one Vercel Function. vercel.json sends every /api/... request here.
import { handleApi } from '../server/app.js';

export default { fetch: handleApi };
