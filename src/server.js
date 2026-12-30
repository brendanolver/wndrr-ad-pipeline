require('dotenv').config();
const path = require('path');
const express = require('express');
const metaAutoSync = require('./lib/metaAutoSync');
const cookieParser = require('cookie-parser');
const { runMigrations } = require('./db');
const { requireAuth } = require('./auth');
const { requireModuleAccess, requireAnyModuleAccess, AI_ADS_MODULES } = require('./lib/permissions');
const { warmAmCache } = require('./lib/apparelmagic');
const { warmPipelineCache } = require('./lib/reportPipeline');
const { warmMetaAdsCache } = require('./lib/metaAds');

const authRoutes = require('./routes/auth');
const styleRoutes = require('./routes/styles');
const categoryRoutes = require('./routes/categories');
const creativeAssetRoutes = require('./routes/creativeAssets');
const boardRoutes = require('./routes/board');
const dashboardRoutes = require('./routes/dashboard');
const dropRoutes = require('./routes/drops');
const creativeTargetRuleRoutes = require('./routes/creativeTargetRules');
const debugRoutes = require('./routes/debug');
const provenWinnerRoutes = require('./routes/provenWinners');
const { router: dropProductPlanRoutes } = require('./routes/dropProductPlans');
const conceptDevelopmentRoutes = require('./routes/conceptDevelopment');
const conceptTypeRoutes = require('./routes/conceptTypes');
const planningSettingsRoutes = require('./routes/planningSettings');
const { router: coreProductRoutes } = require('./routes/coreProducts');
const shootPlanRoutes = require('./routes/shootPlan');
const contentCreatorRoutes = require('./routes/contentCreators');
const { router: highStockProductRoutes } = require('./routes/highStockProducts');
const promotionRoutes = require('./routes/promotions');
const weeklyShootPlanConfirmationRoutes = require('./routes/weeklyShootPlanConfirmation');
const weeklyPlanningProgressRoutes = require('./routes/weeklyPlanningProgress');
const salesCadenceRoutes = require('./routes/salesCadence');
const metaProductMappingRoutes = require('./routes/metaProductMappings');
const creativeResourceRoutes = require('./routes/creativeResources');
const creativeToolkitRoutes = require('./routes/creativeToolkit');
const customerAvatarRoutes = require('./routes/customerAvatars');
const shootingRoutes = require('./routes/shooting');
const referenceLibraryRoutes = require('./routes/referenceLibrary');
const userRoutes = require('./routes/users');
const editingRoutes = require('./routes/editing');
const finalApprovalRoutes = require('./routes/finalApproval');
const adSetupRoutes = require('./routes/adSetup');
const moveBackRoutes = require('./routes/moveBack');
const conceptLifecycleRoutes = require('./routes/conceptLifecycle');
const { libraryRouter: copyLibraryRoutes, adRouter: copyAssistantRoutes } = require('./routes/copyAssistant');
const promotionCreativeRoutes = require('./routes/promotionCreative');
const metaSyncRoutes = require('./routes/metaSync');
const metaClassificationOptionsRoutes = require('./routes/metaClassificationOptions');
const creativePriorityOverrideRoutes = require('./routes/creativePriorityOverrides');
const weeklyVideoPlanRoutes = require('./routes/weeklyVideoPlan');
const opportunitiesRoutes = require('./routes/opportunities');
const versionRoutes = require('./routes/version');
const metaPerformanceRoutes = require('./routes/metaPerformance');
const metaAdMatchingRoutes = require('./routes/metaAdMatching');
const metaArchiveRoutes = require('./routes/metaArchive');
const creativeOpportunitiesRoutes = require('./routes/creativeOpportunities');
const adCreativeRoutes = require('./routes/adCreative');
const coreCreativePlanRoutes = require('./routes/coreCreativePlan');
const updateRequestRoutes = require('./routes/updateRequests');

const app = express();
const PORT = process.env.PORT || 3000;

// Update Requests carry screenshots / PDFs as base64, so it gets its own larger JSON limit (mounted before the default parser).
// Reference Library covers arrive as base64 (5 MB images), so it also gets a larger JSON limit.
app.use('/api/reference-library', cookieParser(), requireAuth, express.json({ limit: '12mb' }));
app.use('/api/update-requests', cookieParser(), requireAuth, express.json({ limit: '40mb' }), updateRequestRoutes);
app.use('/api/copy-library', cookieParser(), requireAuth, express.json({ limit: '8mb' })); // CSV import of the copy reference tabs
app.use('/api/ugc/creators/import', cookieParser(), requireAuth, express.json({ limit: '2mb' })); // a spreadsheet of UGC creators (up to 500 rows)
app.use('/api/ugc/products/read', cookieParser(), requireAuth, express.json({ limit: '12mb' })); // up to 4 screenshots to read products from
app.use('/api/ugc/guide', cookieParser(), requireAuth, express.raw({ type: 'application/pdf', limit: '20mb' })); // the Creator Guide PDF itself (admins)
// AI Ads Builder: the Video Engine on a Mac sends small video previews as base64, so its own routes get a larger
// JSON limit and their own token (no cookie). See docs/ai-ads-builder.md.
const aiBuilderRoutes = require('./routes/aiBuilder');
app.use('/api/ai-builder/machine', express.json({ limit: '20mb' }), aiBuilderRoutes.machineRouter);
// Meta Upload's Read from video sends a few stills of the video as base64 (v2.4.7).
app.use('/api/meta-upload/videos', cookieParser(), requireAuth, express.json({ limit: '4mb' }));
app.use(express.json());
app.use(cookieParser());

// Round 11 module-route protection: applied only where a route mount is
// unambiguously and exclusively one sidebar module's own backing API (see
// the Round 11 brief, item 12 and permissions.js's requireModuleAccess
// comment). concept-development is still deliberately left ungated -- it
// backs BOTH Concept Dev and Tuesday Review, which today always carry the
// SAME access (nobody is restricted from exactly one of the two), but a
// single module key would be wrong the moment that stops being true. That
// gap is reported explicitly rather than silently presented as covered --
// see the Round 11 report's "route/API protection" section.
//
// Production-readiness audit fix: creative-assets, proven-winners and
// drop-product-plans were the same kind of gap and are now closed.
// - proven-winners is single-module in practice (Settings' Proven Winners
//   admin screen is its only real caller -- see loadProductPlan/
//   generateOrTopUpPlan, which read the table directly server-side, never
//   through this route), so a plain requireModuleAccess('planning') fits.
// - drop-product-plans is exclusively Upcoming Drops' own Required
//   Concepts feature (product detail page) -- gating it by 'planning'
//   would have been wrong (it would have blocked Mark/Tllestio/Ronit from
//   a page they ARE allowed into); 'drops' is the module that actually
//   owns it.
// - creative-assets is genuinely different: confirmed by tracing every
//   frontend call site that it's shared, in real, active use, by Board's
//   legacy asset modal AND Concept Dev's delete action AND Editing's
//   editing_owner reassignment AND Drops' Existing Concepts/Required
//   Concepts flows AND Promotion Concept Dev's assignee action -- there is
//   no clean per-action split into "Board-only" vs "shared" without a
//   deeper route refactor that risks breaking one of those real workflows.
//   requireAnyModuleAccess blocks a user who legitimately has NONE of
//   these modules (nobody today, but a real future restriction combination
//   could) while never blocking anyone who has a genuine reason to be
//   here, which is every restricted user this app currently has.
app.use('/api/auth', authRoutes);
app.use('/api/styles', requireAuth, requireModuleAccess('admin'), styleRoutes);
app.use('/api/categories', requireAuth, requireModuleAccess('admin'), categoryRoutes);
app.use(
  '/api/creative-assets',
  requireAuth,
  requireAnyModuleAccess('board', 'concept-dev', 'tuesday-review', 'shooting', 'editing', 'final-approval', 'drops', 'promotions'),
  creativeAssetRoutes
);
app.use('/api/board', requireAuth, requireModuleAccess('board'), boardRoutes);
app.use('/api/dashboard', requireAuth, requireModuleAccess('dashboard'), dashboardRoutes);
app.use('/api/drops', requireAuth, requireModuleAccess('drops'), dropRoutes);
app.use('/api/creative-target-rules', requireAuth, requireModuleAccess('planning'), creativeTargetRuleRoutes);
app.use('/api/debug', requireAuth, requireModuleAccess('planning'), debugRoutes);
app.use('/api/proven-winners', requireAuth, requireModuleAccess('planning'), provenWinnerRoutes);
// v2.3.7: Settings › Creative Playbook › Overall Drop Creative (the concepts a drop with 2+ products gets, and their order); same access as Proven Winners
app.use('/api/drop-creative-concepts', requireAuth, requireModuleAccess('planning'), require('./routes/dropCreativeConcepts'));
// v2.4.1: Settings › Creative Playbook › What the AI has learnt (lessons from Redo feedback that every new set of AI ads follows)
app.use('/api/ai-lessons', requireAuth, requireModuleAccess('planning'), require('./routes/aiLessons'));
// v2.5.5: Settings › Creative Playbook › Edit templates
app.use('/api/concept-templates', requireAuth, requireModuleAccess('planning'), require('./routes/conceptTemplates'));
app.use('/api/drop-product-plans', requireAuth, requireModuleAccess('drops'), dropProductPlanRoutes);
app.use('/api/concept-development', requireAuth, conceptDevelopmentRoutes);
app.use('/api/concept-types', requireAuth, conceptTypeRoutes);
app.use('/api/shooting', requireAuth, requireModuleAccess('shooting'), shootingRoutes);
app.use('/api/planning-settings', requireAuth, requireModuleAccess('planning'), planningSettingsRoutes);
app.use('/api/creative-priority-overrides', requireAuth, requireModuleAccess('planning'), creativePriorityOverrideRoutes);
app.use('/api/weekly-video-plan', requireAuth, requireModuleAccess('planning'), weeklyVideoPlanRoutes);
app.use('/api/opportunities', requireAuth, requireModuleAccess('planning'), opportunitiesRoutes);
app.use('/api/version', requireAuth, versionRoutes);
app.use('/api/core-products', requireAuth, requireModuleAccess('planning'), coreProductRoutes);
// Core creative plan: Planning users; money is stripped server-side for non-admins; never calls Meta.
app.use('/api/core-creative-plan', requireAuth, requireModuleAccess('planning'), coreCreativePlanRoutes);
app.use('/api/shoot-plan', requireAuth, requireModuleAccess('planning'), shootPlanRoutes);
// Shoot Plan > Warehouse Order: hands the week's samples to Tuesday, which places the ApparelMagic order (this app never writes to ApparelMagic itself).
app.use('/api/warehouse-orders', requireAuth, requireModuleAccess('planning'), require('./routes/warehouseOrders'));
app.use('/api/product-image', requireAuth, require('./routes/productImage'));
app.use('/api/content-creators', requireAuth, contentCreatorRoutes);
app.use('/api/high-stock-products', requireAuth, requireModuleAccess('planning'), highStockProductRoutes);
app.use('/api/promotions', requireAuth, requireModuleAccess('promotions'), promotionRoutes);
// Black Friday 2026 creative matrix/ideas/inspiration -- same module gate
// as Promotions itself, since this is purely an extension of that screen.
app.use('/api/promotion-creative', requireAuth, requireModuleAccess('promotions'), promotionCreativeRoutes);
app.use('/api/weekly-shoot-plan-confirmation', requireAuth, requireModuleAccess('planning'), weeklyShootPlanConfirmationRoutes);
app.use('/api/weekly-planning-progress', requireAuth, requireModuleAccess('planning'), weeklyPlanningProgressRoutes);
app.use('/api/sales-cadence', requireAuth, requireModuleAccess('planning'), salesCadenceRoutes);
app.use('/api/meta-product-mappings', requireAuth, metaProductMappingRoutes);
app.use('/api/creative-resources', requireAuth, creativeResourceRoutes);
app.use('/api/creative-toolkit', requireAuth, creativeToolkitRoutes);
app.use('/api/customer-avatars', requireAuth, customerAvatarRoutes);
app.use('/api/reference-library', requireAuth, requireModuleAccess('reference-library'), referenceLibraryRoutes);
app.use('/api/users', requireAuth, userRoutes);
app.use('/api/editing', requireAuth, requireModuleAccess('editing'), editingRoutes);
app.use('/api/ai-builder', requireAuth, requireAnyModuleAccess(...AI_ADS_MODULES), aiBuilderRoutes.userRouter);
// v2.0.7: Generate on each Creative Production concept (the cloud video maker + Dropbox).
app.use('/api/ai-cloud', requireAuth, requireAnyModuleAccess(...AI_ADS_MODULES), require('./routes/aiCloud').router);
// v3.1.0: the AI Ads Builder page's own clips, so only people with that page (Settings › Users, "AI")
app.use('/api/ai-uploads', requireAuth, requireModuleAccess('ai-builder'), require('./routes/aiUploads').router);
app.use('/api/ai-meta', requireAuth, requireAnyModuleAccess(...AI_ADS_MODULES), require('./routes/aiMeta').router);
// v2.4.6: Meta Upload, its own page: a video dragged in goes to Meta through the same template and queue as the AI ads.
app.use('/api/meta-upload', requireAuth, requireModuleAccess('meta-upload'), require('./routes/metaUpload').router);
// v3.1.0: a still uploaded on a static concept's own row (a product's, or Overall Drop Creative) goes to Meta the same way as its video ads.
app.use('/api/concept-stills', requireAuth, requireAnyModuleAccess(...AI_ADS_MODULES), require('./routes/metaUpload').conceptStills);
// UGC: creators, briefs (Claude), gifting (ApparelMagic + Shippit, each off until switched on), content review. See docs/ugc-module.md.
app.use('/api/ugc', requireAuth, requireModuleAccess('ugc'), require('./routes/ugc'));
// v2.1.4: Overall Drop Creative on Upcoming Drops (making their AI ads checks the Editing module itself).
app.use('/api/drop-creatives', requireAuth, requireModuleAccess('drops'), require('./routes/dropCreatives').router);
app.use('/api/concept-examples', requireAuth, requireModuleAccess('drops'), require('./routes/conceptExamples')); // v2.1.8: ▶ Examples (N)
app.use('/api/final-approval', requireAuth, requireModuleAccess('final-approval'), finalApprovalRoutes);
// Ad Setup/Approved (see Part C brief) stay inside Final Approval's own
// existing module key for this first version -- no new permission key,
// per the brief's explicit preference, since nothing about who's allowed
// to see Ad Setup differs from who's allowed to see Final Approval today.
app.use('/api/ad-setup', requireAuth, requireModuleAccess('final-approval'), copyAssistantRoutes);
app.use('/api/ad-setup', requireAuth, requireModuleAccess('final-approval'), adSetupRoutes);
// WNDRR copy library (read-only Google Sheets cache + tone statistics) for the AI Copy Assistant.
app.use('/api/copy-library', requireAuth, requireModuleAccess('final-approval'), copyLibraryRoutes);
// Move Back (QA/testing + workflow correction) touches a concept across
// every stage it can be sent back through, so -- like creative-assets --
// it's gated by requireAnyModuleAccess rather than a single module; the
// route file itself additionally requires requireAdmin on every action,
// since sending real in-flight work backward is a much higher-consequence
// action than viewing/editing within a module a user already has.
// Archive / Kill / Remove Test Concept (see lib/conceptLifecycle.js): available from every production stage, so it is gated like
// Move Back by any production module; Remove Test Concept additionally requires an admin inside the rules.
app.use(
  '/api/concept-lifecycle',
  requireAuth,
  requireAnyModuleAccess('concept-dev', 'tuesday-review', 'shooting', 'editing', 'final-approval'),
  conceptLifecycleRoutes
);
app.use(
  '/api/move-back',
  requireAuth,
  requireAnyModuleAccess('concept-dev', 'tuesday-review', 'shooting', 'editing', 'final-approval'),
  moveBackRoutes
);
// Meta performance data layer, Phase 1 (Meta -> database). No dedicated
// sidebar module exists for this yet, same as metaProductMappingRoutes
// above -- every route inside metaSync.js self-gates with requireAdmin,
// matching that existing precedent rather than inventing a new module key.
app.use('/api/meta-sync', requireAuth, metaSyncRoutes);
// Meta Performance V1: admin-only, read-only over the local Meta tables
// (no Meta calls -- see routes/metaPerformance.js).
app.use('/api/meta-performance', requireAuth, metaPerformanceRoutes);
// Meta Ad Matching V1: admin-only, local-DB-only classification workflow.
app.use('/api/meta-ad-matching', requireAuth, metaAdMatchingRoutes);
// Settings -> Creative Classification (admin-only inside the router): options for Concept / Creator / Creative Style
app.use('/api/meta-classification-options', requireAuth, metaClassificationOptionsRoutes);
// Pre-2026 archive evidence; the one Meta call is the explicit POST /pull (see routes/metaArchive.js).
app.use('/api/meta-archive', requireAuth, metaArchiveRoutes);
// Creative Opportunities V1: admin-only, computed on read from local data (no Meta calls).
app.use('/api/creative-opportunities', requireAuth, creativeOpportunitiesRoutes);
// Ad creative preview: admins + Planning users; media/context only, read-only Meta fetch, cached.
app.use('/api/ad-creative', requireAuth, adCreativeRoutes);

app.use(express.static(path.join(__dirname, '..', 'public')));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

// One-time Creative Playbook refresh (v1.9.8, see lib/playbookRefresh.js). Runs once, guarded by app_one_time_changes. A failure is logged
// and never stops the app starting; the next start-up retries, and every step is safe to repeat.
async function runPlaybookRefresh() {
  try {
    const { pool } = require('./db');
    const refresh = require('./lib/playbookRefresh');
    const first = await refresh.applyPlaybookRefresh(pool);
    if (!first.already) console.log('Creative Playbook refresh applied:', JSON.stringify(first));
    const second = await refresh.applyPlaybookReferenceUpdate(pool); // v1.9.9: new Rug Drop / Styling references, Meta ad covers, kept concepts renamed
    if (!second.already) console.log('Creative Playbook references updated:', JSON.stringify(second));
    if (!first.already || !second.already) require('./lib/referencePreview').backfill(pool).catch(() => {}); // fetch the references' pictures in the background
    const third = await refresh.applyDropUpdatesDec5(pool); // v2.1.6: POV iPhone + Ecom BTS in the Playbook; unassigned Upcoming Drops concepts get Shez / Mark
    if (!third.already) console.log('Upcoming Drops update (v2.1.6) applied:', JSON.stringify(third));
    const fourth = await refresh.applyAiBuilderAccess(pool); // v2.1.7: AI Ads Builder is its own page, on for Lucy, Max and Brendan only
    if (!fourth.already) console.log('AI Ads Builder access (v2.1.7) applied:', JSON.stringify(fourth));
    const fifth = await refresh.applyUnboxingUgcToStills(pool); // v2.3.1: Unboxing / UGC concepts on upcoming drops go to Shez, not Mark
    if (!fifth.already) console.log('Unboxing / UGC to Shez (v2.3.1) applied:', JSON.stringify(fifth));
    const sixth = await require('./lib/dropConcepts').seedOnce(pool); // v2.3.7: the Overall Drop Creative list moves into Settings
    if (!sixth.already) console.log('Overall Drop Creative in Settings (v2.3.7):', JSON.stringify(sixth));
    const seventh = await require('./lib/myAds').fillAssigneeNames(pool); // v2.4.1: people's Assigned To names, for Make my ads (Sheridan = Shez...)
    if (!seventh.already) console.log('Assigned To names (v2.4.1):', JSON.stringify(seventh));
    const allAds = await require('./lib/myAds').turnOnAllAds(pool); // v2.4.2: Make all ads on a drop, for Lucy and Max
    if (!allAds.already) console.log('Make all ads (v2.4.2):', JSON.stringify(allAds));
    const review = await require('./lib/editReview').unreviewLatestOnce(pool); // v2.8.6: each concept's newest unpicked set starts as Needs Review
    if (!review.already) console.log('Edit review status (v2.8.6):', JSON.stringify(review));
    // v2.2.3: the examples the team sent (Meta ads by name) on concepts that have none; one whose ad isn't in the Meta data yet waits for the next start-up
    const examples = await require('./lib/exampleAds').applyTeamExamples(pool);
    if (examples.set.length || examples.kept.length || examples.waiting.length) console.log('Team examples (v2.2.3):', JSON.stringify(examples));
  } catch (err) {
    console.error('Creative Playbook refresh failed (will retry on the next start-up):', err);
  }
}

async function start() {
  await runMigrations();
  await runPlaybookRefresh();
  warmAmCache(); // fire-and-forget -- don't block server startup on a multi-minute AM crawl
  warmPipelineCache(); // fire-and-forget -- same reasoning, for the Report Pipeline's tier CSV
  warmMetaAdsCache(); // fire-and-forget -- same reasoning, for Meta's live ad list
  app.listen(PORT, () => {
    console.log(`WNDRR Ad Pipeline listening on port ${PORT}`);
    // Automatic RECENT Meta performance sync (read-only, rolling window, never a
    // backfill/matching job) -- see lib/metaAutoSync.js. META_AUTO_SYNC=off disables it.
    metaAutoSync.startScheduler();
    // AI Ads → Meta: carries on sending any picked ads that were waiting (paused drafts only; see routes/aiMeta.js).
    require('./routes/aiMeta').startQueue();
    // v2.1.6: every upcoming drop's Dropbox folders (products, their video concepts, and Overall Drop Creative), a little after start-up and every 6 hours.
    require('./lib/dropFolders').startScheduler();
    // v2.5.1: What the AI couldn't do: finished ads' limitations are recorded and their emails sent (and retried) in the background.
    require('./lib/aiLimitations').start();
    // v2.6.8: every upcoming drop's footage in Dropbox, looked at every 10 minutes, for the product pages' Footage column (read only).
    require('./routes/aiCloud').startFootageScheduler();
    // v2.7.7: the on-screen hooks of each Creative Playbook concept's best-selling past ads, read off their covers once (Meta read-only).
    require('./lib/provenHooks').startScheduler(require('./db').pool);
    // v3.2.9: what the caption writer learns from: the reference sheet, read again every day, and the words on the best-selling ads (both read-only).
    require('./lib/copyLibrary').startScheduler(require('./db').pool);
    require('./lib/liveCaptions').startScheduler(require('./db').pool);
    // v3.3.5: UGC brief products waiting for stock are looked at again every 30 minutes (ApparelMagic read-only; it never orders anything).
    require('./lib/ugc/awaiting').startScheduler(require('./db').pool);
    // v2.2.5: a team example whose Meta ad isn't in the app yet (e.g. one that only starts running at a drop's launch) is tried again every 3 hours.
    setInterval(() => {
      require('./lib/exampleAds').applyTeamExamples(require('./db').pool)
        .then((r) => { if (r.set.length) console.log('Team examples (v2.2.5 retry):', JSON.stringify(r)); })
        .catch((err) => console.error('Team examples retry failed:', err.message));
    }, 3 * 60 * 60 * 1000).unref();
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
