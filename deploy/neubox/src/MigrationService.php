<?php
declare(strict_types=1);
namespace Triplogix\Neubox;

/** Compatible with server/authMigration/invite.js and the existing tlx1 invitations. */
final class MigrationService
{
    public function __construct(private readonly Config $config, private readonly Repository $repository) {}
    public static function cleanProfile(array $profile): array
    {
        $clean = [];
        foreach ($profile as $key => $value) {
            if (is_string($key) && preg_match('/password|secret|token|stripe|bank|clabe|card|credential/i', $key)) { continue; }
            $clean[$key] = is_array($value) ? self::cleanProfile($value) : $value;
        }
        return $clean;
    }
    public function profile(array $identity, string $role): array
    {
        requireThat(in_array($role, ['cliente','conductor'], true), 400, 'Aplicación inválida');
        $binding = $this->repository->get('stripeIdentityBindings', $identity['uid'], false);
        requireThat($binding !== null && ($binding->data['status'] ?? '') === 'verified', 404, 'La identidad aún no está vinculada');
        $key = $role === 'cliente' ? 'clientId' : 'driverId';
        requireThat(isset($binding->data[$key]), 403, 'La identidad pertenece a otra aplicación');
        $profile = $this->repository->get($role === 'cliente' ? 'clientes' : 'conductores', safeId($binding->data[$key]));
        self::active($profile, $role, $identity['uid']);
        return ['role' => $role,'profile' => ['id' => $profile->id] + self::cleanProfile($profile->data),'uid' => $identity['uid']];
    }
    public static function active(Document $profile, string $role, string $uid): void
    {
        requireThat(($profile->data['status'] ?? '') !== 'Inactivo' && ($role !== 'conductor' || ($profile->data['status'] ?? '') === 'Aprobado'), 403, 'Expediente suspendido o no aprobado');
        requireThat(empty($profile->data['authUid']) || $profile->data['authUid'] === $uid, 403, 'El expediente pertenece a otra identidad');
    }
    public function claim(array $identity, mixed $token, mixed $role): array
    {
        $this->config->requireMigration();
        requireThat(is_string($token) && strlen($token) <= 1400 && in_array($role, ['cliente','conductor'], true), 400, 'Invitación o aplicación inválida');
        $parts = explode('.', $token); $secret = unbase64url($this->config->value('migrationSigningKey'));
        requireThat(strlen($secret) === 32 && count($parts) === 3 && $parts[0] === 'tlx1' && strlen($parts[1]) <= 1000, 403, 'Invitación inválida');
        requireThat(hash_equals(hash_hmac('sha256', $parts[1], $secret, true), unbase64url($parts[2])), 403, 'Invitación no autorizada');
        $invite = jsonObject(unbase64url($parts[1]));
        requireThat(($invite['v'] ?? 0) === 1 && ($invite['aud'] ?? '') === 'triplogix-auth-migration-v1' &&
            ($invite['role'] ?? '') === $role && ($invite['email'] ?? '') === strtolower(trim($identity['email'])) &&
            is_int($invite['iat'] ?? null) && is_int($invite['exp'] ?? null) && $invite['iat'] <= time() + 60 &&
            $invite['exp'] > time() && $invite['exp'] > $invite['iat'] && $invite['exp'] - $invite['iat'] <= 3600 &&
            is_string($invite['nonce'] ?? null) && strlen($invite['nonce']) >= 20, 403, 'Invitación caducada o incompatible');
        $id = safeId($invite['legacyId'] ?? null);
        $binding = $this->repository->get('stripeIdentityBindings', $identity['uid'], false); $key = $role === 'cliente' ? 'clientId' : 'driverId';
        if ($binding !== null) {
            requireThat(($binding->data['status'] ?? '') === 'verified' && ($binding->data[$key] ?? '') === $id, 409, 'La identidad ya tiene otra vinculación');
            return $this->profile($identity, $role);
        }
        $profile = $this->repository->get($role === 'cliente' ? 'clientes' : 'conductores', $id);
        self::active($profile, $role, $identity['uid']);
        $at = timestamp();
        $this->repository->commit([
            ['collection' => 'stripeIdentityBindings','id' => $identity['uid'],'version' => null,'fields' => [
                'status' => 'verified',$key => $id,'email' => $invite['email'],'linkedAt' => $at,
                'authProvider' => 'firebase-email-verified','migrationVersion' => 'v1']],
            ['collection' => 'stripeLegacyLinks','id' => $role . '_' . $id,'version' => null,'fields' => [
                'uid' => $identity['uid'],'role' => $role,'legacyId' => $id,'linkedAt' => $at]],
            $profile->write(['authUid' => $identity['uid']])
        ]);
        return $this->profile($identity, $role);
    }
}
