<?php
declare(strict_types=1);
namespace Triplogix\Neubox;
require_once dirname(__DIR__) . '/src/bootstrap.php';

final class MemoryRepository implements Repository
{
    public array $documents = []; private int $version = 0; public $beforeCommit = null;
    public function seed(string $collection, string $id, array $data): void
    { $this->documents[$collection . '/' . $id] = new Document($collection, $id, $data, (string) ++$this->version); }
    public function get(string $collection, string $id, bool $required = true): ?Document
    {
        $document = $this->documents[$collection . '/' . $id] ?? null;
        requireThat($document !== null || !$required, 404, 'Registro inexistente'); return $document;
    }
    public function commit(array $writes): void
    {
        if ($this->beforeCommit !== null) { $callback = $this->beforeCommit; $this->beforeCommit = null; $callback($writes); }
        foreach ($writes as $write) {
            $old = $this->get($write['collection'], $write['id'], false);
            requireThat($write['version'] === null ? $old === null : $old?->version === $write['version'], 409, 'Conflicto de versión');
        }
        foreach ($writes as $write) {
            $old = $this->get($write['collection'], $write['id'], false);
            $this->seed($write['collection'], $write['id'], array_replace($old?->data ?? [], $write['fields']));
        }
    }
    public function change(string $collection, string $id, array $fields): void { $this->commit([$this->get($collection, $id)->write($fields)]); }
}
final class FakeStripe implements PaymentProvider
{
    public array $calls = []; public array $objects = []; private array $keys = []; private int $counter = 0;
    public bool $captureTimeout = false; public bool $reversalUnavailable = false; public string $refundStatus = 'succeeded'; public int $actualFee = 824;
    public function request(string $method, string $path, array $parameters = [], ?string $idempotencyKey = null): array
    {
        $this->calls[] = [$method, $path, $parameters, $idempotencyKey];
        if ($method === 'GET') {
            requireThat(isset($this->objects[$path]), 404, 'Objeto de prueba inexistente');
            $value = $this->objects[$path];
            if (str_starts_with($path, '/v1/payment_intents/') && is_array($value['latest_charge'] ?? null)) {
                $value['latest_charge'] = $this->objects['/v1/charges/' . $value['latest_charge']['id']];
            }
            return $value;
        }
        check(is_string($idempotencyKey), 'Mutation must have a key');
        $hash = hash('sha256', jsonEncode([$path, $parameters]));
        if (isset($this->keys[$idempotencyKey])) { check($this->keys[$idempotencyKey][0] === $hash, 'Key reused with different parameters'); return $this->keys[$idempotencyKey][1]; }
        $id = 'test' . ++$this->counter;
        if ($path === '/v1/customers') { $result = $parameters + ['id' => 'cus_' . $id,'livemode' => false]; $resource = '/v1/customers/'; }
        elseif ($path === '/v1/setup_intents') { $result = $parameters + ['id' => 'seti_' . $id,'livemode' => false,'status' => 'requires_payment_method','client_secret' => 'offline_fixture_only']; $resource = '/v1/setup_intents/'; }
        elseif ($path === '/v1/payment_intents') {
            $result = $parameters + ['id' => 'pi_' . $id,'livemode' => false,'status' => 'requires_payment_method','client_secret' => 'offline_fixture_only',
                'amount_received' => 0,'amount_capturable' => 0,'latest_charge' => null]; $resource = '/v1/payment_intents/';
        } elseif (preg_match('~^/v1/payment_intents/(pi_[A-Za-z0-9]+)/capture$~', $path, $matches)) {
            $resource = '/v1/payment_intents/'; $result = $this->objects[$resource . $matches[1]];
            check($result['status'] === 'requires_capture', 'Capture must be authorized');
            $amount = $parameters['amount_to_capture'];
            check($amount <= $result['amount_capturable'], 'Capture exceeds authorization');
            $charge = ['id' => 'ch_' . $id,'livemode' => false,'currency' => 'mxn','payment_intent' => $result['id'],'paid' => true,'captured' => true,
                'disputed' => false,'refunded' => false,'amount_refunded' => 0,'amount' => $amount,'amount_captured' => $amount,
                'balance_transaction' => ['id' => 'txn_' . $id,'currency' => 'mxn','amount' => $amount,'fee' => $this->actualFee]];
            $this->objects['/v1/charges/' . $charge['id']] = $charge;
            $result = array_replace($result, ['status' => 'succeeded','amount_received' => $amount,'amount_capturable' => 0,'latest_charge' => $charge]);
        } elseif (preg_match('~^/v1/payment_intents/(pi_[A-Za-z0-9]+)/cancel$~', $path, $matches)) {
            $resource = '/v1/payment_intents/'; $result = array_replace($this->objects[$resource . $matches[1]], ['status' => 'canceled']);
        } elseif ($path === '/v1/transfers') {
            $result = $parameters + ['id' => 'tr_' . $id,'livemode' => false,'amount_reversed' => 0]; $resource = '/v1/transfers/';
        } elseif ($path === '/v1/refunds') {
            $charge = $this->objects['/v1/charges/' . $parameters['charge']];
            $result = $parameters + ['id' => 're_' . $id,'livemode' => false,'currency' => 'mxn','status' => $this->refundStatus,'payment_intent' => $charge['payment_intent']]; $resource = '/v1/refunds/';
            if ($this->refundStatus === 'succeeded') { $charge['amount_refunded'] += $parameters['amount']; $charge['refunded'] = $charge['amount_refunded'] === $charge['amount']; $this->objects['/v1/charges/' . $charge['id']] = $charge; }
        } elseif (preg_match('~^/v1/transfers/(tr_[A-Za-z0-9]+)/reversals$~', $path, $matches)) {
            requireThat(!$this->reversalUnavailable, 409, 'Cuenta sin saldo de reversión');
            $transfer = $this->objects['/v1/transfers/' . $matches[1]];
            check($parameters['amount'] <= $transfer['amount'] - $transfer['amount_reversed'], 'Over-reversal');
            $transfer['amount_reversed'] += $parameters['amount']; $this->objects['/v1/transfers/' . $matches[1]] = $transfer;
            $result = $parameters + ['id' => 'trr_' . $id,'transfer' => $matches[1],'livemode' => false]; $resource = $path . '/';
        } else { throw new \RuntimeException('Unexpected provider mutation: ' . $path); }
        $this->keys[$idempotencyKey] = [$hash, $result]; $this->objects[$resource . $result['id']] = $result;
        if (str_ends_with($path, '/capture') && $this->captureTimeout) { $this->captureTimeout = false; throw new ApiError(503, 'Timeout after capture'); }
        return $result;
    }
    public function countPosts(string $suffix): int { return count(array_filter($this->calls, static fn ($call) => $call[0] === 'POST' && str_ends_with($call[1], $suffix))); }
}
final class CallbackTransport implements Transport
{
    public array $calls = [];
    public function __construct(private $callback) {}
    public function send(string $method, string $url, array $headers = [], ?string $body = null): array
    { $this->calls[] = [$method, $url, $headers, $body]; return ($this->callback)($method, $url, $headers, $body); }
}
final class FixtureCredentials implements Credentials { public function token(): string { return 'offline-token-never-sent-to-network'; } }

function check(bool $condition, string $message = 'Assertion failed'): void { if (!$condition) { throw new \RuntimeException($message); } }
function ordered(mixed $value): mixed {
    if (!is_array($value)) { return $value; }
    if (!array_is_list($value)) { ksort($value); }
    return array_map(ordered(...), $value);
}
function equal(mixed $actual, mixed $expected): void { check(ordered($actual) === ordered($expected), 'Expected ' . jsonEncode($expected) . ', got ' . jsonEncode($actual)); }
function rejects(int $status, callable $callback): void
{
    try { $callback(); } catch (ApiError $error) { equal($error->status, $status); return; }
    throw new \RuntimeException('Expected HTTP ' . $status);
}
function response(array $body, int $status = 200, array $headers = []): array { return ['status' => $status,'headers' => $headers,'body' => jsonEncode($body)]; }
function fixture(): array
{
    $private = sys_get_temp_dir() . '/tlx-neubox-unit-' . bin2hex(random_bytes(6)); mkdir($private, 0700);
    $config = new Config(['environment' => 'qa','paymentsEnabled' => true,'migrationEnabled' => true,'firestoreRulesAudited' => true,
        'stripeSecretKey' => 'sk_test_offline_fixture','stripeWebhookSecret' => 'whsec_offline_fixture','migrationSigningKey' => base64url(str_repeat('x', 32)),
        'allowedOrigins' => ['https://qa.example.invalid'],'pricing' => ['processingRateBps' => 360,'processingFixedCents' => 300,'processingTaxBps' => 1600]], $private);
    $db = new MemoryRepository(); $stripe = new FakeStripe();
    $client = ['uid' => 'uid_client1','email' => 'client@example.invalid','emailVerified' => true,'admin' => false];
    $admin = ['uid' => 'uid_admin01','email' => 'admin@example.invalid','emailVerified' => true,'admin' => true];
    $db->seed('clientes', 'client0001', ['name' => 'QA client','status' => 'Activo','authUid' => $client['uid']]);
    $db->seed('conductores', 'driver0001', ['name' => 'QA driver','status' => 'Aprobado','authUid' => 'uid_driver1']);
    $db->seed('stripeIdentityBindings', $client['uid'], ['status' => 'verified','clientId' => 'client0001']);
    $db->seed('stripeIdentityBindings', 'uid_driver1', ['status' => 'verified','driverId' => 'driver0001']);
    $db->seed('stripeLegacyLinks', 'conductor_driver0001', ['uid' => 'uid_driver1']);
    $db->seed('stripeConnectDrivers', 'driver0001', ['accountId' => 'acct_offline','environment' => 'test']);
    $db->seed('rutas', 'trip00001', ['clientId' => 'client0001','driverId' => 'driver0001','status' => 'Asignada']);
    $stripe->objects['/v1/accounts/acct_offline'] = ['id' => 'acct_offline','country' => 'MX','charges_enabled' => true,'payouts_enabled' => true,'capabilities' => ['transfers' => 'active']];
    return [$config, $db, $stripe, new FinancialService($config, $db, $stripe), $client, $admin];
}
function authorizeFixture(array $fixture): string
{
    [, $db, $stripe, $finance, $client, $admin] = $fixture;
    $finance->approveQuote($admin, ['tripId' => 'trip00001','baseFareCents' => 10000]);
    $finance->acceptQuote($client, ['tripId' => 'trip00001','clientId' => 'client0001','accepted' => true,'totalCents' => 10000]);
    $result = $finance->authorize($client, ['tripId' => 'trip00001','clientId' => 'client0001']);
    $stripe->objects['/v1/payment_intents/' . $result['id']]['status'] = 'requires_capture';
    $stripe->objects['/v1/payment_intents/' . $result['id']]['amount_capturable'] = 10000;
    return $result['id'];
}
function captureFixture(array $fixture, int $amount = 10000): string
{
    $id = authorizeFixture($fixture); [, $db,, $finance,, $admin] = $fixture;
    $db->change('rutas', 'trip00001', ['status' => 'Finalizado']);
    $finance->approveFinal($admin, ['tripId' => 'trip00001','reviewedReceipt' => true,'finalBaseFareCents' => $amount]);
    $finance->capture($admin, ['tripId' => 'trip00001']); return $id;
}
function eventFor(array $fixture, string $payment, string $id = 'evt_offline0001', string $type = 'payment_intent.succeeded', ?array $object = null): array
{
    [$config] = $fixture;
    $body = jsonEncode(['id' => $id,'livemode' => false,'type' => $type,'data' => ['object' => $object ?? ['id' => $payment,'object' => 'payment_intent']]]);
    return [$body, 't=' . time() . ',v1=' . hash_hmac('sha256', time() . '.' . $body, $config->value('stripeWebhookSecret'))];
}
function webhook(array $fixture, string $payment, string $eventId = 'evt_offline0001'): array
{
    [$config, $db, $stripe] = $fixture;
    return (new WebhookService($config, $db, $stripe))->handle(...eventFor($fixture, $payment, $eventId));
}

$tests = [];
$tests['same financial policy as JavaScript; actual 824-cent fee is not the quote estimate'] = static function (): void {
    $split = Pricing::split(10000, 824); equal($split['commissionCents'], 1000); equal($split['driverCents'], 8176);
    $quote = Pricing::quote(10000, ['processingRateBps' => 360,'processingFixedCents' => 300,'processingTaxBps' => 1600]);
    equal($quote['totalCents'], 10000); check($quote['estimatedProcessingCents'] !== 824);
    if (($file = getenv('TRIPLOGIX_JS_FIXTURES')) !== false) {
        $fixtures = jsonObject((string) file_get_contents($file));
        foreach ($fixtures['quotes'] as $case) { equal(Pricing::quote($case['input']['baseFareCents'], $case['input']), $case['expected']); }
    }
};
$tests['reject fractional/negative money, wrong Firebase project and LIVE keys'] = static function (): void {
    rejects(400, static fn () => cents(1000.5)); rejects(400, static fn () => cents(-1));
    rejects(423, static fn () => new Config(['firebaseProjectId' => 'sistema-transporte-dec9d'], '/tmp'));
    rejects(423, static fn () => new Config(['stripeSecretKey' => 'sk_live_forbidden_fixture'], '/tmp'));
    rejects(423, static fn () => (new Config([], '/tmp'))->requirePayments());
};
$tests['quote authorization requires admin, explicit customer consent, private binding and approved driver'] = static function (): void {
    $f = fixture(); [, $db,, $finance, $client, $admin] = $f;
    rejects(403, static fn () => $finance->approveQuote($client, ['tripId' => 'trip00001','baseFareCents' => 10000]));
    $finance->approveQuote($admin, ['tripId' => 'trip00001','baseFareCents' => 10000]);
    rejects(409, static fn () => $finance->authorize($client, ['tripId' => 'trip00001','clientId' => 'client0001']));
    rejects(409, static fn () => $finance->acceptQuote($client, ['tripId' => 'trip00001','clientId' => 'client0001','accepted' => true,'totalCents' => 9999]));
    rejects(403, static fn () => $finance->acceptQuote(['uid' => 'another_uid'], ['tripId' => 'trip00001','clientId' => 'client0001','accepted' => true,'totalCents' => 10000]));
    $finance->acceptQuote($client, ['tripId' => 'trip00001','clientId' => 'client0001','accepted' => true,'totalCents' => 10000]);
    $db->change('conductores', 'driver0001', ['status' => 'Pendiente']);
    rejects(403, static fn () => $finance->authorize($client, ['tripId' => 'trip00001','clientId' => 'client0001']));
};
$tests['authorization stays manual, uses separate transfers, and cannot transfer before a signed webhook'] = static function (): void {
    $f = fixture(); [,,$stripe,$finance,$client,$admin] = $f; $id = authorizeFixture($f);
    $payment = $stripe->objects['/v1/payment_intents/' . $id]; equal($payment['capture_method'], 'manual'); equal($payment['amount'], 10000);
    check(empty($payment['transfer_data'])); check(empty($payment['application_fee_amount'])); equal($payment['payment_method_options']['card']['request_three_d_secure'], 'automatic');
    $finance->authorize($client, ['tripId' => 'trip00001','clientId' => 'client0001']); equal($stripe->countPosts('/v1/payment_intents'), 1);
    rejects(409, static fn () => $finance->settle($admin, ['tripId' => 'trip00001'])); equal($stripe->countPosts('/v1/transfers'), 0);
};
$tests['partial capture cannot exceed the authorization and settles from actual balance fee'] = static function (): void {
    $f = fixture(); [, $db, $stripe, $finance,, $admin] = $f; $id = authorizeFixture($f); $stripe->actualFee = 702;
    $db->change('rutas', 'trip00001', ['status' => 'Finalizado']);
    rejects(409, static fn () => $finance->approveFinal($admin, ['tripId' => 'trip00001','reviewedReceipt' => true,'finalBaseFareCents' => 10001]));
    $finance->approveFinal($admin, ['tripId' => 'trip00001','reviewedReceipt' => true,'finalBaseFareCents' => 8000]); $finance->capture($admin, ['tripId' => 'trip00001']);
    rejects(409, static fn () => $finance->settle($admin, ['tripId' => 'trip00001'])); webhook($f, $id);
    $result = $finance->settle($admin, ['tripId' => 'trip00001']); equal($result['driverCents'], 6498); equal($result['commissionCents'], 800); equal($result['stripeFeeCents'], 702);
};
$tests['full capture, duplicate webhook and duplicate settlement issue exactly one transfer'] = static function (): void {
    $f = fixture(); [, $db, $stripe, $finance,, $admin] = $f; $id = captureFixture($f);
    webhook($f, $id); equal(webhook($f, $id)['duplicate'], true);
    $result = $finance->settle($admin, ['tripId' => 'trip00001']); equal($result['driverCents'], 8176); equal($result['commissionCents'], 1000);
    equal($finance->settle($admin, ['tripId' => 'trip00001'])['alreadyAllocated'], true); equal($stripe->countPosts('/v1/transfers'), 1);
    equal($db->get('stripeOrders', 'trip00001')->data['state'], 'allocated_to_driver'); check(!isset($result['bankDepositCompleted']));
};
$tests['a timeout after capture recovers the lock without creating another capture'] = static function (): void {
    $f = fixture(); [, $db, $stripe, $finance,, $admin] = $f; $id = authorizeFixture($f);
    $db->change('rutas', 'trip00001', ['status' => 'Finalizado']); $finance->approveFinal($admin, ['tripId' => 'trip00001','reviewedReceipt' => true,'finalBaseFareCents' => 10000]);
    $stripe->captureTimeout = true; rejects(503, static fn () => $finance->capture($admin, ['tripId' => 'trip00001']));
    equal($finance->capture($admin, ['tripId' => 'trip00001'])['alreadyCaptured'], true); equal($stripe->countPosts('/capture'), 1);
    equal($db->get('stripeOrders', 'trip00001')->data['activeOperation'], null); webhook($f, $id);
    equal($finance->settle($admin, ['tripId' => 'trip00001'])['driverCents'], 8176);
};
$tests['cancel before capture, and reject cancellation of captured money'] = static function (): void {
    $f = fixture(); [, $db, $stripe, $finance, $client] = $f; $id = authorizeFixture($f); $db->change('rutas', 'trip00001', ['status' => 'Cancelado']);
    equal($finance->cancel($client, ['tripId' => 'trip00001','clientId' => 'client0001'])['status'], 'canceled');
    equal($finance->cancel($client, ['tripId' => 'trip00001','clientId' => 'client0001'])['alreadyCanceled'], true); equal($stripe->countPosts('/cancel'), 1);
    $g = fixture(); [, $db,, $finance, $client] = $g; captureFixture($g); $db->change('rutas', 'trip00001', ['status' => 'Cancelado']);
    rejects(409, static fn () => $finance->cancel($client, ['tripId' => 'trip00001','clientId' => 'client0001']));
};
$tests['refund and independent reversal are idempotent and retain fee reconciliation hold'] = static function (): void {
    $f = fixture(); [, $db, $stripe, $finance,, $admin] = $f; $id = captureFixture($f); webhook($f, $id); $finance->settle($admin, ['tripId' => 'trip00001']);
    $input = ['tripId' => 'trip00001','requestId' => 'refund00001','reviewedPlan' => true,'amountCents' => 10000,'reverseTransferCents' => 8176];
    $result = $finance->refund($admin, $input); equal($result['refundStatus'], 'succeeded'); equal($result['recoveryStatus'], 'reversed');
    equal($finance->refund($admin, $input)['alreadyRefunded'], true); equal($stripe->countPosts('/v1/refunds'), 1); equal($stripe->countPosts('/reversals'), 1);
    check(!empty($db->get('stripeOrders', 'trip00001')->data['financialHold'])); rejects(409, static fn () => $finance->settle($admin, ['tripId' => 'trip00001']));
    rejects(409, static fn () => $finance->refund($admin, array_replace($input, ['amountCents' => 1000])));
};
$tests['refund succeeded but recovery failed is reported honestly and can resume safely'] = static function (): void {
    $f = fixture(); [, $db, $stripe, $finance,, $admin] = $f; $id = captureFixture($f); webhook($f, $id); $finance->settle($admin, ['tripId' => 'trip00001']);
    $input = ['tripId' => 'trip00001','requestId' => 'refund00002','reviewedPlan' => true,'amountCents' => 10000,'reverseTransferCents' => 8176];
    $stripe->reversalUnavailable = true; $result = $finance->refund($admin, $input); equal($result['refundStatus'], 'succeeded'); equal($result['recoveryStatus'], 'pending');
    check(!empty($db->get('stripeOrders', 'trip00001')->data['activeOperation']));
    $stripe->reversalUnavailable = false; equal($finance->refund($admin, $input)['recoveryStatus'], 'reversed'); equal($stripe->countPosts('/v1/refunds'), 1);
};
$tests['webhook signature requires raw body, tolerates rotated signatures, rejects replay and LIVE'] = static function (): void {
    $f = fixture(); $id = 'pi_offline'; [$body, $signature] = eventFor($f, $id); $secret = $f[0]->value('stripeWebhookSecret');
    equal(WebhookService::verifySignature($body, $signature, $secret)['livemode'], false);
    WebhookService::verifySignature($body, $signature . ',v1=' . str_repeat('0', 64), $secret);
    rejects(400, static fn () => WebhookService::verifySignature($body . ' ', $signature, $secret));
    rejects(400, static fn () => WebhookService::verifySignature($body, $signature, $secret, time() + 301));
    $live = str_replace('"livemode":false', '"livemode":true', $body); $signed = 't=' . time() . ',v1=' . hash_hmac('sha256', time() . '.' . $live, $secret);
    rejects(400, static fn () => WebhookService::verifySignature($live, $signed, $secret));
};
$tests['dispute webhook places durable hold and never claims a transfer is a bank deposit'] = static function (): void {
    $f = fixture(); [$config, $db, $stripe, $finance,, $admin] = $f; $pi = captureFixture($f); webhook($f, $pi);
    $charge = $stripe->objects['/v1/payment_intents/' . $pi]['latest_charge'];
    $stripe->objects['/v1/disputes/dp_offline'] = ['id' => 'dp_offline','status' => 'needs_response','amount' => 10000,'charge' => $charge['id']];
    $event = eventFor($f, $pi, 'evt_dispute0001', 'charge.dispute.created', ['id' => 'dp_offline','object' => 'dispute','charge' => $charge['id']]);
    (new WebhookService($config, $db, $stripe))->handle(...$event);
    equal($db->get('stripeOrders', 'trip00001')->data['disputeHold'], true); rejects(409, static fn () => $finance->settle($admin, ['tripId' => 'trip00001']));
    webhook($f, $pi, 'evt_delayed0001'); equal($db->get('stripeOrders', 'trip00001')->data['state'], 'disputed'); equal($stripe->countPosts('/v1/transfers'), 0);
};
$tests['unresolved old Stripe mutation cannot be repeated after key retention window'] = static function (): void {
    [, $db, $stripe] = fixture(); $ops = new Operations($db, $stripe); $id = $ops->id('old', 'old00001'); $parameters = ['metadata' => ['triplogixClientId' => 'client0001']];
    $db->seed('stripeFinancialOperations', $id, ['state' => 'started','startedAtUnix' => time() - 86400,'requestHash' => hash('sha256', jsonEncode(['/v1/customers', $parameters]))]);
    rejects(409, static fn () => $ops->execute('old', 'old00001', '/v1/customers', $parameters, '/v1/customers')); equal(count($stripe->calls), 0);
};
$tests['Firestore commit requires versions; competing writes cannot overwrite accepted quote'] = static function (): void {
    $f = fixture(); [, $db,, $finance,, $admin] = $f;
    $finance->approveQuote($admin, ['tripId' => 'trip00001','baseFareCents' => 10000]); $first = $db->get('stripeOrders', 'trip00001');
    $db->change('stripeOrders', 'trip00001', ['totalCents' => 12000]); rejects(409, static fn () => $db->commit([$first->write(['totalCents' => 9000])]));
    equal($db->get('stripeOrders', 'trip00001')->data['totalCents'], 12000);
    $transport = new CallbackTransport(static fn () => response([])); $firestore = new Firestore($transport, new FixtureCredentials());
    rejects(500, static fn () => $firestore->commit([['collection' => 'stripeOrders','id' => 'trip00001','fields' => ['state' => 'bad']]])); equal(count($transport->calls), 0);
};
$tests['migration preserves profile ID, strips nested secrets and prevents duplicate ownership'] = static function (): void {
    [$config, $db] = fixture(); $identity = ['uid' => 'uid_new0001','email' => 'new@example.invalid','emailVerified' => true];
    $db->seed('clientes', 'legacy0001', ['name' => 'Existing QA','status' => 'Activo','password' => 'offline-legacy-value','nested' => ['secretKey' => 'offline','safe' => 'kept']]);
    $payload = ['v' => 1,'aud' => 'triplogix-auth-migration-v1','role' => 'cliente','legacyId' => 'legacy0001','email' => $identity['email'],
        'iat' => time(),'exp' => time() + 1800,'nonce' => base64url(random_bytes(24))];
    $body = base64url(jsonEncode($payload)); $token = 'tlx1.' . $body . '.' . base64url(hash_hmac('sha256', $body, unbase64url($config->value('migrationSigningKey')), true));
    if (($file = getenv('TRIPLOGIX_JS_FIXTURES')) !== false) { $token = jsonObject((string) file_get_contents($file))['invite']; }
    $service = new MigrationService($config, $db); $result = $service->claim($identity, $token, 'cliente');
    equal($result['profile']['id'], 'legacy0001'); check(!isset($result['profile']['password'])); check(!isset($result['profile']['nested']['secretKey'])); equal($result['profile']['nested']['safe'], 'kept');
    equal($service->claim($identity, $token, 'cliente')['profile']['id'], 'legacy0001');
    rejects(403, static fn () => $service->claim(array_replace($identity, ['uid' => 'uid_other001']), $token, 'cliente'));
    rejects(403, static fn () => $service->claim($identity, $token, 'conductor'));
    rejects(403, static fn () => $service->claim(array_replace($identity, ['email' => 'other@example.invalid']), $token, 'cliente'));
};
$tests['Firebase JWT signature, staging audience, revoked user, and current admin claim'] = static function (): void {
    [$config] = fixture(); $key = openssl_pkey_new(['private_key_bits' => 2048,'private_key_type' => OPENSSL_KEYTYPE_RSA]); check($key !== false);
    $public = openssl_pkey_get_details($key)['key']; $state = ['revoked' => false,'admin' => true];
    $transport = new CallbackTransport(static function ($method, $url) use ($public, &$state): array {
        if (str_contains($url, '/metadata/x509/')) { return response(['fixture_kid' => $public], 200, ['cache-control' => 'max-age=3600']); }
        return response(['users' => [['localId' => 'uid_crypto01','email' => 'crypto@example.invalid','emailVerified' => true,'disabled' => false,
            'validSince' => (string) ($state['revoked'] ? time() + 10 : time() - 100),'customAttributes' => jsonEncode(['admin' => $state['admin']])]]]);
    });
    $claims = ['aud' => Config::PROJECT,'iss' => 'https://securetoken.google.com/' . Config::PROJECT,'sub' => 'uid_crypto01','iat' => time(),
        'auth_time' => time(),'exp' => time() + 3600,'email' => 'crypto@example.invalid','email_verified' => true,'admin' => true];
    $sign = static function (array $payload, string $algorithm = 'RS256') use ($key): string {
        $body = base64url(jsonEncode(['alg' => $algorithm,'kid' => 'fixture_kid'])) . '.' . base64url(jsonEncode($payload));
        openssl_sign($body, $signature, $key, OPENSSL_ALGO_SHA256); return 'Bearer ' . $body . '.' . base64url($signature);
    };
    $verifier = new FirebaseIdentity($transport, new FixtureCredentials(), $config);
    equal($verifier->verify($sign($claims))['admin'], true); $state['admin'] = false; equal($verifier->verify($sign($claims))['admin'], false);
    $state['revoked'] = true; rejects(401, static fn () => $verifier->verify($sign($claims))); $state['revoked'] = false;
    rejects(401, static fn () => $verifier->verify($sign(array_replace($claims, ['aud' => 'sistema-transporte-dec9d']))));
    rejects(401, static fn () => $verifier->verify($sign($claims, 'none')));
    rejects(401, static fn () => $verifier->verify($sign(array_replace($claims, ['exp' => time() - 1]))));
    rejects(403, static fn () => $verifier->verify($sign(array_replace($claims, ['email_verified' => false]))));
};
$tests['public HTTP contracts are closed by default, enforce CORS and do not leak secrets'] = static function (): void {
    [$base, $db, $stripe] = fixture(); $config = new Config(['allowedOrigins' => ['https://qa.example.invalid']], $base->privateDirectory);
    $http = new CallbackTransport(static fn ($method, $url) => response([], str_contains($url, 'stripe.com') ? 401 : 200));
    $app = new App($config, $http, $db, new FirebaseIdentity($http, new FixtureCredentials(), $config), $stripe);
    equal($app->handle('GET', '/api/health', [], [], '')[0], 200);
    equal($app->handle('POST', '/api/stripe/capture', [], [], '{}')[0], 401);
    equal($app->handle('POST', '/api/stripe/capture', ['authorization' => 'Bearer offline'], [], '{}')[0], 423);
    equal($app->handle('GET', '/api/stripe/capture', [], [], '')[0], 405);
    equal($app->handle('POST', '/api/stripe/capture', ['origin' => 'https://attacker.invalid'], [], '{}')[0], 403);
    equal($app->handle('GET', '/private/config.php', [], [], '')[0], 404);
    equal($app->handle('POST', '/api/stripe/capture', [], [], str_repeat('a', 131073))[0], 413);
    $result = $app->handle('GET', '/api/diagnostics', [], [], '')[1]; check(!str_contains(jsonEncode($result), $base->privateDirectory));
    check(!str_contains(jsonEncode($result), 'offline_fixture')); equal($result['realChargesEnabled'], false);
    equal(count($stripe->calls), 0);
};
$tests['temporary Google token must expire within 15 minutes, use staging SA and owner-only permissions'] = static function (): void {
    [$config] = fixture(); $path = $config->privatePath('google-token.json');
    $value = ['access_token' => str_repeat('x', 40),'project_id' => Config::PROJECT,'service_account' => Config::ACCOUNT,'issued_at' => time(),'expires_at' => time() + 899];
    writePrivate($path, jsonEncode($value)); $provider = new TemporaryGoogleToken($config); equal($provider->token(), $value['access_token']);
    writePrivate($path, jsonEncode(array_replace($value, ['expires_at' => time() + 3600]))); rejects(503, static fn () => $provider->token());
    writePrivate($path, jsonEncode(array_replace($value, ['project_id' => 'sistema-transporte-dec9d']))); rejects(503, static fn () => $provider->token());
    writePrivate($path, jsonEncode($value)); chmod($path, 0644); clearstatcache(); rejects(503, static fn () => $provider->token());
};

$tests['financial order review is administrator-only and never returns arbitrary private fields'] = static function (): void {
    [, $db,, $finance, $client, $admin] = fixture();
    $finance->approveQuote($admin, ['tripId' => 'trip00001','baseFareCents' => 10000]);
    $db->change('stripeOrders', 'trip00001', ['internalSecret' => 'must-not-leak']);
    rejects(403, static fn () => $finance->adminOrder($client, ['tripId' => 'trip00001']));
    $result = $finance->adminOrder($admin, ['tripId' => 'trip00001']);
    equal($result['tripId'], 'trip00001'); equal($result['routeStatus'], 'Asignada'); equal($result['totalCents'], 10000);
    check(!isset($result['internalSecret'])); equal($result['livemode'], false);
};

$failures = 0;
foreach ($tests as $name => $test) {
    try { $test(); echo 'PASS ' . $name . "\n"; }
    catch (\Throwable $error) { $failures++; echo 'FAIL ' . $name . ': ' . $error->getMessage() . "\n"; }
}
echo count($tests) . ' scenarios, ' . $failures . " failures. Offline provider fixtures; not a Stripe/Firebase E2E result.\n";
exit($failures === 0 ? 0 : 1);
