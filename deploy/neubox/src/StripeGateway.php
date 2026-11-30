<?php
declare(strict_types=1);
namespace Triplogix\Neubox;

interface PaymentProvider { public function request(string $method, string $path, array $parameters = [], ?string $idempotencyKey = null): array; }

final class StripeGateway implements PaymentProvider
{
    // Same version as the existing, locked stripe@22.1.0 JavaScript SDK.
    public const API_VERSION = '2026-04-22.dahlia';
    public function __construct(private readonly Config $config, private readonly Transport $http) {}
    public function request(string $method, string $path, array $parameters = [], ?string $idempotencyKey = null): array
    {
        $this->config->requirePayments();
        requireThat(in_array($method, ['GET','POST'], true) && preg_match('~^/v1/[A-Za-z0-9_/-]+$~D', $path) === 1, 500, 'Ruta Stripe inválida');
        requireThat($method !== 'POST' || (is_string($idempotencyKey) && preg_match('/^[A-Za-z0-9_-]{8,240}$/D', $idempotencyKey) === 1), 500, 'Se requiere idempotencia');
        $normalize = static function (mixed $value) use (&$normalize): mixed {
            return is_array($value) ? array_map($normalize, $value) : (is_bool($value) ? ($value ? 'true' : 'false') : $value);
        };
        $query = http_build_query($normalize($parameters), '', '&', PHP_QUERY_RFC3986);
        $headers = ['Authorization: Bearer ' . $this->config->value('stripeSecretKey'), 'Stripe-Version: ' . self::API_VERSION];
        if ($idempotencyKey !== null) { $headers[] = 'Idempotency-Key: ' . $idempotencyKey; }
        if ($method === 'POST') { $headers[] = 'Content-Type: application/x-www-form-urlencoded'; }
        $response = $this->http->send($method, 'https://api.stripe.com' . $path . ($method === 'GET' && $query !== '' ? '?' . $query : ''), $headers, $method === 'POST' ? $query : null);
        requireThat(!in_array($response['status'], [401,403,429], true) && $response['status'] < 500, 503, 'Stripe TEST no está disponible; verifica la configuración privada');
        requireThat($response['status'] >= 200 && $response['status'] < 300, 409, 'Stripe no pudo completar la operación de prueba');
        $value = jsonObject($response['body']);
        requireThat(($value['livemode'] ?? false) !== true, 423, 'Operaciones LIVE deshabilitadas');
        return $value;
    }
}

/** Durable request identity survives crashes. Uncertain old requests fail closed. */
final class Operations
{
    public function __construct(private readonly Repository $repository, private readonly PaymentProvider $stripe) {}
    public function id(string $kind, string $anchor): string { return hash('sha256', $kind . ':' . $anchor); }
    public function execute(string $kind, string $anchor, string $path, array $parameters, string $resource): array
    {
        $id = $this->id($kind, $anchor); $fingerprint = hash('sha256', jsonEncode([$path, $parameters]));
        $operation = $this->repository->get('stripeFinancialOperations', $id, false);
        if ($operation === null) {
            $this->repository->commit([['collection' => 'stripeFinancialOperations','id' => $id,'version' => null,
                'fields' => ['state' => 'started','requestHash' => $fingerprint,'startedAtUnix' => time(),'kind' => $kind]]]);
            $operation = $this->repository->get('stripeFinancialOperations', $id);
        }
        requireThat(($operation->data['requestHash'] ?? '') === $fingerprint, 409, 'No se puede reutilizar una operación con otros importes o destino');
        if (($operation->data['state'] ?? '') === 'completed') {
            return $this->stripe->request('GET', $resource . '/' . safeId($operation->data['providerId']));
        }
        // Stripe may prune keys after 24 hours. Never blindly repeat an uncertain mutation then.
        requireThat(time() - ($operation->data['startedAtUnix'] ?? 0) < 23 * 3600, 409, 'Operación pendiente de conciliación; no se repetirá automáticamente');
        $result = $this->stripe->request('POST', $path, $parameters, 'triplogix-qa-' . $id);
        $providerId = safeId($result['id'] ?? null);
        $current = $this->repository->get('stripeFinancialOperations', $id);
        if (($current->data['state'] ?? '') === 'completed') {
            requireThat(($current->data['providerId'] ?? '') === $providerId, 409, 'Operación duplicada inconsistente');
        } else {
            $this->repository->commit([$current->write(['state' => 'completed','providerId' => $providerId,'completedAt' => timestamp()])]);
        }
        return $result;
    }
}
