<?php
declare(strict_types=1);
// Copy ONLY to /home/portalic/triplogix-private/qa/config.php, permissions 0600.
// Never put credentials in this repository or in public/.
return [
    'environment' => 'qa',
    'firebaseProjectId' => 'triplogix-auth-staging',
    'paymentsEnabled' => false,
    'migrationEnabled' => false,
    'firestoreRulesAudited' => false,
    'stripeSecretKey' => '',
    'stripePublishableKey' => '',
    'stripeWebhookSecret' => '',
    'migrationSigningKey' => '',
    'allowedOrigins' => [],
    'driverReturnUrl' => '',
    'driverRefreshUrl' => '',
    // Estimates only, not the final amount used for a transfer.
    'pricing' => ['processingRateBps' => 360,'processingFixedCents' => 300,'processingTaxBps' => 1600,'connectEstimatedFeeCents' => 0],
];
