/**
 * 「千问办公积分」读数：紧贴模型选择器左侧，显示当前账号的可用积分。
 *
 * 挂载位置与 WorkBuddy 插件一致：`conversation.input.right` 是 composer 行里
 * 紧跟 `conversation.input.model` 的 `list` 槽位，注册进去就落在模型选择器
 * 左边（`order: -10` 让它比同槽位的其它条目更靠左）。
 *
 * **只在会话选中千问办公的模型时出现。** 积分属于千问办公账号，把它摆在
 * 别的 provider 旁边会让这一行描述一份该回答根本没花过的账。
 *
 * **它是读数，不是按钮。** 硬币图形加数字，和右侧推理等级同高；没有 hover
 * 底色、没有指针样式，句子留在 `title` 里。
 *
 * 数据来自宿主插件自己的回环路由 `/plugins/dsh-qwenwork-bridge/balance`，
 * 所以这里没有任何凭据逻辑 —— 只渲染。
 */
window.__ModuleLoader__.load({
  id: 'dsh-qwenwork-bridge',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState, useSyncExternalStore } = React

    /** 千问办公在这台机器上的 provider id（与 lib/index.js 的 providerId 一致）。 */
    const PROVIDER_ID = 'qwenwork'

    /** 角标所在的槽位。 */
    const SEAT = 'conversation.input.right'

    /** 槽位内条目名。 */
    const SEAT_ID = 'qwenwork-credit-balance'

    /**
     * 多久重读一次余额（毫秒）。
     *
     * 两分钟：每次读取都是一次真实的上游计费请求，数字只在花钱时才变，
     * 而窗口重新获得焦点时本来也会补一次。
     */
    const POLL_INTERVAL_MS = 120_000

    /** 余额读数：`—` 在界面上不出现，读不到就不画。 */
    function formatCredit(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
      if (Number.isInteger(value)) return String(value)
      return value.toFixed(2).replace(/\.?0+$/u, '')
    }

    /** 硬币堆图形：与 WorkBuddy 同一套 16×16 线条画，颜色继承文字。 */
    function CoinGlyph() {
      return h(
        'svg',
        {
          width: 16,
          height: 16,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        h('ellipse', { cx: 8, cy: 4.7, rx: 4.7, ry: 1.25 }),
        h('path', { d: 'M3.3 4.7V10.7A4.7 1.25 0 0 0 12.7 10.7V4.7' }),
        h('path', { d: 'M3.3 7.7A4.7 1.25 0 0 0 12.7 7.7' }),
      )
    }

    /**
     * 读一次余额。
     *
     * 读不到就返回 undefined ——「不知道」比一个 0 或 `—` 诚实，一个错的
     * 余额比不显示更糟。
     */
    async function readBalance(signal) {
      try {
        const res = await fetch('/plugins/dsh-qwenwork-bridge/balance', {
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
          cache: 'no-store',
          signal,
        })
        if (!res.ok) return undefined
        const body = await res.json().catch(() => undefined)
        if (body === undefined || body.error !== undefined) return undefined
        const remaining = body.quota?.remaining
        const label = formatCredit(remaining)
        if (label === undefined) return undefined
        return {
          label,
          plan: typeof body.plan?.name === 'string' ? body.plan.name : '',
          exceeded: body.quota?.exceeded === true,
        }
      } catch {
        return undefined
      }
    }

    /** composer 行里的积分读数。 */
    function CreditBalance({ directory }) {
      const selection = useSyncExternalStore(
        useCallback((listener) => directory.subscribe(listener), [directory]),
        useCallback(() => directory.getSnapshot(), [directory]),
        useCallback(() => directory.getSnapshot(), [directory]),
      ).current
      // `current` 还没投影出来时是 `null`，所以只能用「有值」判断。
      const mine = selection != null && selection.provider === PROVIDER_ID

      const [balance, setBalance] = useState(undefined)
      const mounted = useRef(true)

      useEffect(() => {
        mounted.current = true
        if (!mine) {
          // 不是千问办公的模型：不显示，也不再读。
          setBalance(undefined)
          return undefined
        }
        const controller = new AbortController()
        const read = async () => {
          const next = await readBalance(controller.signal)
          if (!mounted.current || controller.signal.aborted) return
          setBalance(next)
        }
        void read()
        const timer = window.setInterval(() => {
          void read()
        }, POLL_INTERVAL_MS)
        // 数字最可能过期的时候，正是用户回来看它的时候。
        const onFocus = () => {
          void read()
        }
        window.addEventListener('focus', onFocus)
        return () => {
          mounted.current = false
          controller.abort()
          window.clearInterval(timer)
          window.removeEventListener('focus', onFocus)
        }
      }, [mine])

      if (!mine || balance === undefined) return null

      const title = `${balance.plan === '' ? '千问办公' : balance.plan}｜可用积分 ${balance.label}`
      return h(
        'span',
        {
          title,
          'aria-label': title,
          style: {
            height: 28,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            whiteSpace: 'nowrap',
            color: balance.exceeded === true ? '#d9534f' : 'var(--dsw-alias-label-tertiary, inherit)',
            cursor: 'default',
            userSelect: 'none',
          },
        },
        h(CoinGlyph, null),
        h(
          'span',
          {
            style: {
              fontSize: 12,
              lineHeight: 1,
              fontVariantNumeric: 'tabular-nums',
            },
          },
          balance.label,
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // `modelDirectories` 可能晚于本 fiber 启动，所以在 scoped 回调里等它，
        // 而不是把它写进 inject 顶住整个条目。
        ctx.inject(['modelDirectories'], (scope) => {
          scope.slots.inject(SEAT, () =>
            scope.slots.register(
              {
                name: SEAT,
                id: SEAT_ID,
                // 同槽位里排最左，紧贴模型选择器。
                order: -10,
                inject: (sessionId) => ({
                  directory: scope.modelDirectories.directoryFor(sessionId).store,
                }),
              },
              CreditBalance,
            ),
          )
        })
      },
    }
  },
})
