<?php
declare(strict_types=1);
namespace Triplogix\Neubox;

/** Port of src/stripeConnectQuote.js. Integer cents; no customer fee gross-up. */
final class Pricing
{
    public const VERSION = 'connect-mx-mauricio-10-after-fees-v2';
    public static function commission(int $total): int { return intdiv(cents($total) + 5, 10); }
    public static function split(int $total, int $fee): array
    {
        cents($total, 1000); cents($fee);
        $commission = self::commission($total); $driver = $total - $commission - $fee;
        requireThat($driver > 0, 409, 'La comisión real no deja un importe transferible al conductor');
        return ['currency' => 'mxn','totalCents' => $total,'commissionCents' => $commission,'stripeFeeCents' => $fee,
            'driverCents' => $driver,'commissionBps' => 1000,'version' => self::VERSION];
    }
    public static function quote(int $total, array $pricing): array
    {
        cents($total, 1000);
        $rate = $pricing['processingRateBps'] ?? null; $fixed = $pricing['processingFixedCents'] ?? null;
        $tax = $pricing['processingTaxBps'] ?? null; $connect = $pricing['connectEstimatedFeeCents'] ?? 0;
        foreach ([$rate, $fixed, $tax, $connect] as $value) { cents($value); }
        requireThat($rate <= 9900 && $tax <= 10000, 503, 'Política de estimación inválida');
        $fee = intdiv(($total * $rate + ($fixed + $connect) * 10000) * (10000 + $tax) + 99999999, 100000000);
        $split = self::split($total, $fee);
        unset($split['stripeFeeCents']);
        return $split + ['baseFareCents' => $total,'estimatedDriverCents' => $split['driverCents'],
            'estimatedProcessingCents' => $fee,'driverIsEstimated' => true,'settlementMode' => 'separate_charges_and_transfers'];
    }
}
