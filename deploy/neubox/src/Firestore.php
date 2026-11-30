<?php
declare(strict_types=1);
namespace Triplogix\Neubox;

final class Document
{
    public function __construct(public readonly string $collection, public readonly string $id, public readonly array $data, public readonly string $version) {}
    public function write(array $fields): array { return ['collection' => $this->collection, 'id' => $this->id, 'fields' => $fields, 'version' => $this->version]; }
}
interface Repository
{
    public function get(string $collection, string $id, bool $required = true): ?Document;
    /** Every write is create-only or conditional on the version read earlier. */
    public function commit(array $writes): void;
}

final class Firestore implements Repository
{
    private const COLLECTIONS = ['clientes','conductores','rutas','stripeIdentityBindings','stripeLegacyLinks',
        'stripeConnectDrivers','stripeCustomers','stripeOrders','stripeWebhookEvents','stripeFinancialOperations','stripeRefunds','stripeDisputes'];
    public function __construct(private readonly Transport $http, private readonly Credentials $credentials) {}
    private function name(string $collection, string $id): string
    {
        requireThat(in_array($collection, self::COLLECTIONS, true), 500, 'Colección no permitida');
        return 'projects/' . Config::PROJECT . '/databases/(default)/documents/' . $collection . '/' . safeId($id);
    }
    public function get(string $collection, string $id, bool $required = true): ?Document
    {
        $response = $this->http->send('GET', 'https://firestore.googleapis.com/v1/' . $this->name($collection, $id), ['Authorization: Bearer ' . $this->credentials->token()]);
        if ($response['status'] === 404) { requireThat(!$required, 404, 'Registro inexistente'); return null; }
        requireThat($response['status'] === 200, 503, 'No se pudo leer Firestore');
        $value = jsonObject($response['body']);
        requireThat(is_string($value['updateTime'] ?? null), 503, 'Versión Firestore no disponible');
        return new Document($collection, $id, array_map(self::unpack(...), $value['fields'] ?? []), $value['updateTime']);
    }
    public function commit(array $writes): void
    {
        requireThat(count($writes) > 0 && count($writes) <= 20, 500, 'Transacción inválida');
        $encoded = [];
        foreach ($writes as $write) {
            requireThat(array_key_exists('version', $write), 500, 'Toda escritura requiere precondición');
            $fields = $write['fields'];
            $item = ['update' => ['name' => $this->name($write['collection'], $write['id']), 'fields' => (object) array_map(self::pack(...), $fields)],
                'currentDocument' => $write['version'] === null ? ['exists' => false] : ['updateTime' => $write['version']]];
            if ($write['version'] !== null) { $item['updateMask'] = ['fieldPaths' => array_keys($fields)]; }
            $encoded[] = $item;
        }
        $response = $this->http->send('POST', 'https://firestore.googleapis.com/v1/projects/' . Config::PROJECT . '/databases/(default)/documents:commit',
            ['Authorization: Bearer ' . $this->credentials->token(), 'Content-Type: application/json'], jsonEncode(['writes' => $encoded]));
        requireThat(!in_array($response['status'], [409,412], true), 409, 'El registro cambió; actualiza antes de continuar');
        // Firestore reports ALREADY_EXISTS as HTTP 409, FAILED_PRECONDITION as HTTP 400.
        if ($response['status'] === 400 && str_contains($response['body'], 'FAILED_PRECONDITION')) { throw new ApiError(409, 'El registro cambió; actualiza antes de continuar'); }
        requireThat($response['status'] === 200, 503, 'No se pudo confirmar la transacción Firestore');
    }
    public static function pack(mixed $value): array
    {
        if ($value === null) { return ['nullValue' => null]; }
        if (is_string($value)) { return ['stringValue' => $value]; }
        if (is_bool($value)) { return ['booleanValue' => $value]; }
        if (is_int($value)) { return ['integerValue' => (string) $value]; }
        if (is_float($value) && is_finite($value)) { return ['doubleValue' => $value]; }
        if (is_array($value)) {
            return array_is_list($value) ? ['arrayValue' => ['values' => array_map(self::pack(...), $value)]] :
                ['mapValue' => ['fields' => (object) array_map(self::pack(...), $value)]];
        }
        throw new ApiError(400, 'Valor Firestore inválido');
    }
    public static function unpack(array $value): mixed
    {
        if (array_key_exists('stringValue', $value)) { return $value['stringValue']; }
        if (array_key_exists('integerValue', $value)) { $number = filter_var($value['integerValue'], FILTER_VALIDATE_INT); requireThat($number !== false, 503, 'Entero Firestore fuera de rango'); return $number; }
        if (array_key_exists('doubleValue', $value)) { return $value['doubleValue']; }
        if (array_key_exists('booleanValue', $value)) { return $value['booleanValue']; }
        if (array_key_exists('timestampValue', $value)) { return $value['timestampValue']; }
        if (array_key_exists('nullValue', $value)) { return null; }
        if (array_key_exists('arrayValue', $value)) { return array_map(self::unpack(...), $value['arrayValue']['values'] ?? []); }
        if (array_key_exists('mapValue', $value)) { return array_map(self::unpack(...), $value['mapValue']['fields'] ?? []); }
        throw new ApiError(503, 'Formato Firestore no soportado');
    }
}
