import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { ArrowRight, Check, Clock3, FileText, LockKeyhole, ShieldCheck } from 'lucide-react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAuth } from '../../../contexts/AuthContext'
import { useCart } from '../../../contexts/CartContext'
import { api, ApiError } from '../../../lib/api'
import { tw } from '../../../lib/tailwind-styles'
import type { QuoteRequest } from '../../../types'

const quoteSchema = z.object({
  requester_email: z.email('Enter a valid email address'),
  requester_contact_person: z.string().min(2, 'Contact name is required'),
  requester_phone: z.string().min(6, 'Phone number is required'),
  requester_company_name: z.string().optional(),
  notes: z.string().optional(),
})

type QuoteForm = z.infer<typeof quoteSchema>

const quoteDefaults = (user: ReturnType<typeof useAuth>['user']): QuoteForm => ({
  requester_email: user?.email ?? '',
  requester_contact_person: `${user?.first_name ?? ''} ${user?.last_name ?? ''}`.trim(),
  requester_phone: user?.phone_number ?? '',
  requester_company_name: user?.profile.company_name ?? '',
  notes: '',
})

export function CheckoutPage() {
  const cart = useCart()
  const auth = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [completedQuote, setCompletedQuote] = useState<QuoteRequest | null>(null)
  const [manual, setManual] = useState(false)
  const shortages = cart.items.filter(({ product, quantity }) =>
    product.is_stock_tracked !== false && quantity > product.inventory_quantity)
  const needsReview = shortages.some(({ product }) => !product.allow_backorders)
  const requestInvoice = !manual && !needsReview
  const { register, handleSubmit, reset, setError, formState: { errors, isDirty } } = useForm<QuoteForm>({
    defaultValues: quoteDefaults(auth.user),
  })
  useEffect(() => {
    if (auth.ready && auth.user && !isDirty)
      reset(quoteDefaults(auth.user))
  }, [auth.ready, auth.user, isDirty, reset])
  const quote = useMutation({
    mutationFn: async (values: QuoteForm) => {
      const payload = {
        ...values,
        request_invoice: requestInvoice,
        items: cart.items.map((item) => ({
          product: item.product.id,
          quantity: item.quantity,
          specifications: {},
        })),
      }
      const bytes = new TextEncoder().encode(JSON.stringify([auth.user?.id, payload]))
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      const storageKey = 'quote-retry:' + Array.from(new Uint8Array(digest)).join('.')
      const key = sessionStorage.getItem(storageKey) || crypto.randomUUID()
      sessionStorage.setItem(storageKey, key)
      const result = await api.createQuote({ ...payload, submission_key: key })
      sessionStorage.removeItem(storageKey)
      return result
    },
    onSuccess(value) {
      setCompletedQuote(value)
      cart.clear()
      queryClient.invalidateQueries({ queryKey: ['quotes', 'mine'] })
      toast.success(value.invoice_number ? `Invoice ${value.invoice_number} issued` : `Quote request ${value.quote_number} submitted`)
    },
    onError(error) {
      toast.error(error instanceof ApiError ? error.message : 'Could not submit the quote request')
    },
  })

  if (!cart.items.length && !completedQuote) return <Navigate to="/cart" replace />
  if (!completedQuote && cart.isCatalogRefreshing) return <main className={tw('route-loading')}>Checking saved cart products...</main>
  if (!completedQuote && cart.catalogRefreshError) return <main className={tw('route-message')}><FileText size={34}/><h1>Cart needs to be refreshed</h1><p>We could not verify the current products, prices, or availability in your saved cart.</p><button className={tw('action-button action-button-secondary')} type="button" onClick={cart.retryCatalogRefresh}>Try again</button><Link className={tw('text-link')} to="/cart">Back to cart</Link></main>

  if (completedQuote) {
    return (
      <main className={tw('checkout-complete shell')}>
        <span><Check size={36} /></span>
        <p className={tw('eyebrow')}>{completedQuote.quote_number}</p>
        <h1>{completedQuote.invoice_number ? `Invoice ${completedQuote.invoice_number} is ready` : 'Our team will review your request.'}</h1>
        <p>{completedQuote.invoice_number ? 'Check your email for the PDF invoice and payment instructions.' : 'A specialist will confirm pricing, availability and delivery.'}</p>
        {completedQuote.invoice_number && completedQuote.admin_message && <p>{completedQuote.admin_message}</p>}
        {!auth.user ? <p>We also sent a secure quote link to your email. Create an account with that same email, then open the email link to connect and track your quote.</p> : null}
        <div>
          <Link className={tw('primary-action')} to={auth.user ? '/account' : '/register'}>{auth.user ? 'View quote requests' : 'Create account'} <ArrowRight size={17} /></Link>
          {!auth.user ? <Link to="/shop">Continue shopping</Link> : null}
          <button type="button" onClick={() => navigate('/')}>Return home</button>
        </div>
      </main>
    )
  }

  const submit = handleSubmit((values) => {
    const parsed = quoteSchema.safeParse(values)
    if (!parsed.success) {
      parsed.error.issues.forEach((issue) => setError(issue.path[0] as keyof QuoteForm, { message: issue.message }))
      return
    }
    quote.mutate(parsed.data)
  })

  return (
    <main className={tw('checkout-page')}>
      <section className={tw('page-title')}>
        <div className={tw('shell checkout-title')}>
          <div><p className={tw('eyebrow')}>CART</p><h1>{requestInvoice ? 'Request an invoice' : 'Request a quote'}</h1></div>
          <ol><li className={tw('active')}><span>1</span>Contact</li><li><span>2</span>Review</li><li><span>3</span>Submitted</li></ol>
        </div>
      </section>
      <section className={tw('checkout-content')}>
        <form className={tw('shell checkout-grid')} onSubmit={submit}>
          <div className={tw('checkout-fields')}>
            <fieldset>
              <legend>Contact information</legend>
              <label>Contact person<input {...register('requester_contact_person')} /><small>{errors.requester_contact_person?.message}</small></label>
              <div className={tw('field-row')}>
                <label>Email address<input type="email" {...register('requester_email')} /><small>{errors.requester_email?.message}</small></label>
                <label>Phone<input {...register('requester_phone')} /><small>{errors.requester_phone?.message}</small></label>
              </div>
              <label>Company<input {...register('requester_company_name')} /></label>
              <label>Requirements or notes<textarea rows={5} placeholder="Tell us about quantities, delivery timing or configuration requirements." {...register('notes')} /></label>
            </fieldset>
            <div className={tw('payment-excluded')}>
              <Clock3 size={22} />
              <div>
                {needsReview ? <p>Our team needs to confirm stock before issuing an invoice.</p> :
                  <label><input type="checkbox" checked={manual} onChange={e => setManual(e.target.checked)} /> Request custom pricing instead</label>}
                {requestInvoice && shortages.map(({product, quantity}) =>
                  <p key={product.id}>{product.name}: {quantity - product.inventory_quantity} on backorder. Delivery date to be confirmed.</p>)}
              </div>
            </div>
          </div>
          <aside className={tw('checkout-summary')}>
            <h2>Request summary</h2>
            {cart.items.map(({ product, quantity, is_automatic }) => (
              <div className={tw('checkout-line')} key={`${product.id}-${is_automatic ? 'automatic' : 'manual'}`}>
                <span>{product.name} x {quantity}{is_automatic ? <small className={tw('automatic-license-label')}><LockKeyhole size={13}/>Automatically added - {product.license_billing_model === 'per_radio' ? 'Annual radio coverage' : 'Required license'}</small> : null}</span>
                <strong>${(Number(product.current_price) * quantity).toFixed(2)}</strong>
              </div>
            ))}
            <dl>
              <div><dt>Estimated subtotal</dt><dd>${cart.subtotal.toFixed(2)}</dd></div>
              <div><dt>Shipping and total</dt><dd>{requestInvoice ? 'Shown on invoice' : 'To be confirmed'}</dd></div>
            </dl>
            <button className={tw('primary-action')} type="submit" disabled={quote.isPending}>
              <FileText size={18} />{quote.isPending ? 'Submitting request...' : requestInvoice ? 'Request invoice' : 'Submit quote request'}
            </button>
            <p><ShieldCheck size={16} />No payment will be collected</p>
          </aside>
        </form>
      </section>
    </main>
  )
}
