import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:kit/kit.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../../data/store.dart';
import '../../data/view.dart';
import '../../domain/dates.dart';
import '../../domain/models.dart';
import '../../domain/money.dart';
import '../../domain/sources.dart';
import '../../domain/reconcile.dart';
import '../sheets/reconcile_sheet.dart';
import '../sheets/transfer_sheet.dart';
import '../sheets/tx_sheet.dart';
import '../widgets/page.dart';
import '../widgets/progress_trail.dart';
import '../widgets/tx_list.dart';

class HomePage extends ConsumerWidget {
  const HomePage({super.key, required this.onSeeAll});

  final VoidCallback onSeeAll;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final recent = ref.watch(transactionsProvider).take(6).toList();
    return PageList(
      children: [
        const ReconcileBanner(),
        const _BalanceCard(),
        const _SourcesCard(),
        const _GoalCard(),
        KitCard(
          padding: const EdgeInsets.fromLTRB(Space.s4, Space.s4, Space.s4, Space.s2),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              CardHeader(
                title: 'Recent',
                action: recent.isEmpty
                    ? null
                    : Pressable(
                        onTap: onSeeAll,
                        child: Text(
                          'See all',
                          style: context.text.labelLarge!.copyWith(color: context.kit.accentText),
                        ),
                      ),
              ),
              if (recent.isEmpty)
                const EmptyState(
                  icon: LucideIcons.receiptText,
                  title: 'Nothing here yet',
                  body:
                      'Add the money you already have with Money in, then log what comes in and '
                      'goes out.',
                )
              else
                TxColumn(items: recent),
            ],
          ),
        ),
      ],
    );
  }
}

/// Shown when a count is due.
class ReconcileBanner extends ConsumerWidget {
  const ReconcileBanner({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final settings = ref.watch(settingsProvider);
    final today = todayIso();
    if (settings == null || !isReconcileDue(settings, today)) return const SizedBox.shrink();
    final t = context.kit;
    return Container(
      padding: const EdgeInsets.all(Space.s3),
      decoration: BoxDecoration(color: t.warningSoft, borderRadius: BorderRadius.circular(Radii.lg)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(LucideIcons.bellRing, size: 18, color: t.warningText),
              Space.s2.w,
              Expanded(
                child: Text(
                  'Count what each source holds and compare it with the app.',
                  style: context.text.bodyMedium!.copyWith(color: t.warningText),
                ),
              ),
            ],
          ),
          Space.s3.h,
          Row(
            children: [
              KitButton(
                label: 'Count now',
                small: true,
                variant: ButtonVariant.primary,
                onPressed: () => openReconcileSheet(context),
              ),
              Space.s2.w,
              KitButton(
                label: 'Snooze 1 day',
                small: true,
                variant: ButtonVariant.ghost,
                onPressed: () async {
                  try {
                    await ref.read(dataProvider.notifier).saveSettings({
                      'reconcileSnoozedUntil': addDays(today, 1),
                    });
                  } on ApiException catch (e) {
                    Toasts.show(e.message);
                  }
                },
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _BalanceCard extends ConsumerWidget {
  const _BalanceCard();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.kit;
    final money = ref.watch(moneyProvider);
    final balance = ref.watch(balanceProvider);
    final month = ref.watch(thisMonthProvider);

    Widget stat(IconData icon, Color color, String label, String value) => Semantics(
      label: '$label $value',
      excludeSemantics: true,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 16, color: color),
          4.w,
          Text(value, style: context.text.bodyMedium!.num.copyWith(fontWeight: FontWeight.w600)),
        ],
      ),
    );

    return KitCard(
      padding: const EdgeInsets.all(Space.s5),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('BALANCE', style: context.text.labelSmall),
          Space.s1.h,
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              money.total(balance),
              style: context.text.displayLarge!.num.copyWith(
                color: balance < 0 ? t.negative : t.text,
              ),
            ),
          ),
          Space.s2.h,
          Wrap(
            spacing: Space.s4,
            runSpacing: Space.s1,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text('This month', style: context.text.bodyMedium!.copyWith(color: t.textMuted)),
              stat(LucideIcons.arrowDownLeft, t.positive, 'In', money.total(month.inEur)),
              stat(LucideIcons.arrowUpRight, t.negative, 'Out', money.total(month.outEur)),
            ],
          ),
          Space.s4.h,
          Row(
            children: [
              Expanded(
                child: KitButton(
                  label: 'Money in',
                  icon: LucideIcons.plus,
                  variant: ButtonVariant.positive,
                  block: true,
                  onPressed: () => openTxSheet(context, type: TxType.moneyIn),
                ),
              ),
              Space.s3.w,
              Expanded(
                child: KitButton(
                  label: 'Money out',
                  icon: LucideIcons.minus,
                  variant: ButtonVariant.negative,
                  block: true,
                  onPressed: () => openTxSheet(context, type: TxType.moneyOut),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _GoalCard extends ConsumerWidget {
  const _GoalCard();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final goal = ref.watch(goalProvider);
    final progress = ref.watch(progressProvider);
    if (goal == null || progress == null) return const SizedBox.shrink();
    final t = context.kit;
    final money = ref.watch(moneyProvider);
    final milestones = ref.watch(milestonesProvider);
    final balance = goal.balanceEur < 0 ? 0 : goal.balanceEur;
    final body = context.text.bodyMedium!;
    final strong = body.copyWith(fontWeight: FontWeight.w600);

    return KitCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(goal.name, style: context.text.titleMedium),
                    2.h,
                    Text.rich(
                      TextSpan(
                        children: [
                          TextSpan(text: money.total(balance), style: strong.num),
                          TextSpan(
                            text: ' of ${money.total(goal.amountEur)}',
                            style: body.num.copyWith(color: t.textMuted),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              Text(
                '${(progress.fraction * 100).floor()}%',
                style: context.text.headlineMedium!.num.copyWith(color: t.accentText),
              ),
            ],
          ),
          Space.s4.h,
          ProgressTrail(goal: goal, milestones: milestones),
          Space.s3.h,
          if (progress.goalReached)
            Text('Goal reached. Well done.', style: strong)
          else if (progress.next != null)
            Text.rich(
              TextSpan(
                style: body,
                children: [
                  const TextSpan(text: 'Next: '),
                  TextSpan(text: progress.next!.name, style: strong),
                  TextSpan(text: ' · ${money.total(progress.remainingToNext)} to go', style: body.num),
                ],
              ),
            )
          else
            Text(
              '${milestones.isNotEmpty ? 'Every milestone reached. ' : ''}'
              '${money.total(progress.remainingToGoal)} to the goal',
              style: body.num,
            ),
          if (progress.latestAchieved != null) ...[
            4.h,
            Text.rich(
              TextSpan(
                style: body.copyWith(color: t.positive),
                children: [
                  const TextSpan(text: 'You can afford '),
                  TextSpan(
                    text: progress.latestAchieved!.name,
                    style: const TextStyle(fontWeight: FontWeight.w600),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// What each source holds: as entered (per currency), or all in EUR or DZD at the default rate.
class _SourcesCard extends ConsumerWidget {
  const _SourcesCard();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = context.kit;
    final balances = ref.watch(sourceBalancesProvider);
    final transfers = ref.watch(transfersProvider);
    final rate = ref.watch(rateProvider);
    final view = ref.watch(prefProvider(sourcesViewPref)) ?? 'entered';
    final as = switch (view) {
      'EUR' => Currency.eur,
      'DZD' => Currency.dzd,
      _ => null,
    };
    final body = context.text.bodyMedium!;
    final muted = body.copyWith(color: t.textMuted);
    final value = body.num.copyWith(fontWeight: FontWeight.w600);
    Color? tone(int v) => v < 0 ? t.negative : null;

    final shown = [
      for (final s in sources)
        (name: s.name, list: balances.where((b) => b.source == s.id && b.amount != 0).toList()),
    ].where((r) => r.list.isNotEmpty).toList();

    Widget line(String label, List<Widget> amounts, {bool strong = false}) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Text(label, style: strong ? body.copyWith(fontWeight: FontWeight.w700) : muted),
          ),
          Column(crossAxisAlignment: CrossAxisAlignment.end, children: amounts),
        ],
      ),
    );

    Widget amount(int v, Currency c) =>
        Text(formatMoney(v, c), style: value.copyWith(color: tone(v)));

    final total = as == null ? null : sourceTotalIn(balances, as, rate);
    final converts = as != null && shown.any((r) => r.list.any((b) => b.currency != as));

    return KitCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const CardHeader(title: 'Where it is'),
          KitSegmented<String>(
            value: as == null ? 'entered' : view,
            dense: true,
            onChanged: (v) => ref.read(prefsProvider.notifier).set(sourcesViewPref, v),
            options: const [
              SegOption('entered', 'As entered'),
              SegOption('EUR', 'EUR'),
              SegOption('DZD', 'DZD'),
            ],
          ),
          Space.s3.h,
          if (shown.isEmpty)
            Text(
              'Pick a source when you add money in or out, and its balance shows here.',
              style: muted,
            )
          else ...[
            for (final r in shown)
              line(r.name, [
                if (as == null)
                  for (final b in r.list) amount(b.amount, b.currency)
                else
                  amount(sourceTotalIn(r.list, as, rate), as),
              ]),
            if (total != null && as != null) ...[
              Divider(color: t.border),
              line('Total', [amount(total, as)], strong: true),
            ],
          ],
          if (converts) ...[
            2.h,
            Text("At today's rate, €1 = ${formatRate(rate)} DA.", style: context.text.bodySmall),
          ],
          Space.s3.h,
          Row(
            children: [
              KitButton(
                label: 'Move money',
                icon: LucideIcons.arrowLeftRight,
                small: true,
                onPressed: () => openTransferSheet(context),
              ),
              Space.s2.w,
              KitButton(
                label: 'Count',
                icon: LucideIcons.scale,
                small: true,
                variant: ButtonVariant.ghost,
                onPressed: () => openReconcileSheet(context),
              ),
            ],
          ),
          if (transfers.isNotEmpty) ...[
            Space.s4.h,
            Text('Recent moves', style: context.text.labelLarge!.copyWith(color: t.textMuted)),
            for (final tr in transfers.take(4))
              Pressable(
                onTap: () => openTransferSheet(context, transfer: tr),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: Space.s2),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          '${sourceName(tr.fromSource)} → ${sourceName(tr.toSource)}',
                          style: body.copyWith(fontWeight: FontWeight.w500),
                        ),
                      ),
                      Text(formatDay(tr.date), style: muted),
                      Space.s3.w,
                      Text(formatMoney(tr.amountOriginal, tr.currency), style: value),
                    ],
                  ),
                ),
              ),
          ],
        ],
      ),
    );
  }
}
