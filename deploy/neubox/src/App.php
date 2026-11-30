<?php
declare(strict_types=1);
namespace Triplogix\Neubox;

final class App
{
    private const ACTIONS = ['approve-quote' => 'approveQuote','quote' => 'quote','order' => 'adminOrder','accept-quote' => 'acceptQuote',
        'authorize' => 'authorize','approve-final' => 'approveFinal','capture' => 'capture','settle' => 'settle','cancel' => 'cancel',
        'connect-onboard' => 'onboard','driver-status' => 'driverStatus','refund' => 'refund','reverse-transfer' => 'reverseTransfer'];
    public function __construct(private readonly Config $config, private readonly Transport $http, private readonly Repository $repository,
        private readonly FirebaseIdentity $identities, private readonly PaymentProvider $stripe) {}
    /** Returns [HTTP status, JSON object, headers]. HTTP errors never include provider bodies or secrets. */
    public function handle(string $method, string $path, array $headers, array $query, string $raw): array
    {
        $responseHeaders = ['Cache-Control' => 'no-store','Content-Type' => 'application/json; charset=utf-8',
            'X-Content-Type-Options' => 'nosniff','Referrer-Policy' => 'no-referrer','X-Robots-Tag' => 'noindex, nofollow'];
        try {
            requireThat(strlen($raw) <= 131072, 413, 'Solicitud demasiado grande');
            $origin = $headers['origin'] ?? '';
            requireThat($origin === '' || in_array($origin, $this->config->value('allowedOrigins', []), true), 403, 'Origen no permitido');
            if ($origin !== '') { $responseHeaders += ['Access-Control-Allow-Origin' => $origin,'Vary' => 'Origin',
                'Access-Control-Allow-Headers' => 'Authorization, Content-Type','Access-Control-Allow-Methods' => 'POST, GET, OPTIONS']; }
            if ($method === 'OPTIONS') { return [204, [], $responseHeaders]; }
            if (in_array($path, ['/','/api/health'], true)) {
                requireThat($method === 'GET', 405, 'Método no permitido');
                return [200, ['service' => 'triplogix-api','environment' => 'qa','release' => Config::RELEASE,'status' => 'ok',
                    'realChargesEnabled' => false,'paymentsEnabled' => $this->config->value('paymentsEnabled', false) === true && $this->config->value('firestoreRulesAudited', false) === true], $responseHeaders];
            }
            if ($path === '/api/diagnostics') {
                requireThat($method === 'GET', 405, 'Método no permitido');
                return [200, $this->diagnostics(), $responseHeaders];
            }
            if ($path === '/api/stripe/config') {
                requireThat($method === 'GET', 405, 'Método no permitido');
                $enabled = false;
                try { $this->config->requirePayments(); (new TemporaryGoogleToken($this->config))->token(); $enabled = true; } catch (ApiError) { /* Expected until private QA configuration is ready. */ }
                return [200, ['sandboxEnabled' => $enabled,'livemode' => false,'commissionBps' => 1000,'currency' => 'mxn','realChargesEnabled' => false,
                    'requiresVerifiedFirebaseAuth' => true,'publishableKey' => $enabled ? $this->config->value('stripePublishableKey', '') : '',
                    'message' => $enabled ? 'Solo Stripe TEST.' : 'Stripe Connect desactivado por defecto.'], $responseHeaders];
            }
            if ($path === '/api/stripe/quote-preview') {
                requireThat($method === 'POST', 405, 'Método no permitido'); $input = jsonObject($raw);
                return [200, Pricing::quote(cents($input['baseFareCents'] ?? null, 1000), ['processingRateBps' => 360,'processingFixedCents' => 300,'processingTaxBps' => 1600]) +
                    ['simulatorOnly' => true,'notice' => 'Estimación sin orden, cargo ni autorización.'], $responseHeaders];
            }
            if ($path === '/api/stripe/webhook') {
                requireThat($method === 'POST', 405, 'Método no permitido'); $this->config->requirePayments();
                return [200, (new WebhookService($this->config, $this->repository, $this->stripe))->handle($raw, $headers['stripe-signature'] ?? ''), $responseHeaders];
            }
            $migration = str_starts_with($path, '/api/auth-migration/');
            $action = str_starts_with($path, '/api/stripe/') ? substr($path, strlen('/api/stripe/')) : ($path === '/api/setup-intent' ? 'setup-intent' : '');
            requireThat(in_array($path, ['/api/auth-migration/me','/api/auth-migration/claim','/api/setup-intent'], true) || isset(self::ACTIONS[$action]), 404, 'Ruta no disponible');
            $expectedMethod = in_array($action, ['driver-status','quote','order'], true) || $path === '/api/auth-migration/me' ? 'GET' : 'POST';
            requireThat($method === $expectedMethod, 405, 'Método no permitido');
            $authorization = $headers['authorization'] ?? '';
            requireThat(str_starts_with($authorization, 'Bearer '), 401, 'Se requiere Firebase Authentication');
            if ($migration) { $this->config->requireMigration(); } else { $this->config->requirePayments(); }
            $identity = $this->identities->verify($authorization);
            $input = $method === 'GET' ? $query : jsonObject($raw);
            if ($migration) {
                $service = new MigrationService($this->config, $this->repository);
                $result = $path === '/api/auth-migration/me' ? $service->profile($identity, $input['role'] ?? '') : $service->claim($identity, $input['invite'] ?? null, $input['role'] ?? null);
            } else {
                $service = new FinancialService($this->config, $this->repository, $this->stripe);
                $handler = $action === 'setup-intent' ? 'setupIntent' : self::ACTIONS[$action];
                $result = $service->$handler($identity, $input);
            }
            return [200, $result, $responseHeaders];
        } catch (ApiError $error) { return [$error->status, ['error' => $error->getMessage()], $responseHeaders]; }
        catch (\Throwable) { return [500, ['error' => 'Operación no disponible; requiere revisión del servidor'], $responseHeaders]; }
    }
    private function diagnostics(): array
    {
        $path = $this->config->privatePath('diagnostics.json'); $cached = null;
        if (is_file($path) && !is_link($path)) { $cached = json_decode((string) file_get_contents($path), true); }
        if (is_array($cached) && ($cached['expires'] ?? 0) > time() && ($cached['result']['release'] ?? '') === Config::RELEASE) { return $cached['result']; }
        $ready = PHP_VERSION_ID >= 80300;
        foreach (['curl','openssl','json','mbstring','hash'] as $extension) { $ready = $ready && extension_loaded($extension); }
        $tls = [];
        foreach (['google' => 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com','stripe' => 'https://api.stripe.com/v1/balance'] as $provider => $url) {
            try { $response = $this->http->send('GET', $url); $tls[$provider] = $provider === 'google' ? $response['status'] === 200 : $response['status'] === 401; }
            catch (\Throwable) { $tls[$provider] = false; }
        }
        $private = is_dir($this->config->privateDirectory) && !is_link($this->config->privateDirectory) && (fileperms($this->config->privateDirectory) & 0077) === 0;
        $result = ['service' => 'triplogix-api','environment' => 'qa','release' => Config::RELEASE,'runtimeReady' => $ready,
            'outboundHttps' => $tls,'privateStorageReady' => $private,'realChargesEnabled' => false,'paymentsEnabled' => false];
        if ($private) { writePrivate($path, jsonEncode(['expires' => time() + 3600,'result' => $result])); }
        return $result;
    }
}
