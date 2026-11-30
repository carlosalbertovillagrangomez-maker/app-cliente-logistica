# Stripe router — staging

Nine payment actions share one HTTP function, with explicit rewrites preserving existing client paths. Auth migration, config, quote preview, setup intent and raw signed webhook remain separate. This refactor is for non-commercial sandbox QA; it does not authorize commercial use of Vercel Hobby or enable real payments. No handler business logic was changed. Verify all routes on deployed Preview before enabling test payments. The independent webhook retains its original raw-body configuration.
