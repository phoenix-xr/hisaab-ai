from datetime import date, timedelta
import uuid

from sqlalchemy.orm import Session

from app.core.timezone import now_ist, next_weekday, today_ist
from app.models.db_models import (
    AuditLog,
    CashCollection,
    Conversation,
    Customer,
    Delivery,
    DeliveryEvidence,
    Dispute,
    Invoice,
    Merchant,
    Message,
    OrderChangeRequest,
    Payment,
    Subscription,
    SubscriptionPlan,
)
from app.models.enums import (
    CashCollectionStatus,
    DeliveryStatus,
    DisputeResolutionAction,
    DisputeStatus,
    PaymentMode,
    PaymentStatus,
    SubscriptionStatus,
)
from app.services.billing import get_or_create_monthly_invoice, recalculate_invoice

SAMPLE_NAMES = [
    "Riya Sharma",
    "Arjun Mehta",
    "Neha Gupta",
    "Vikram Singh",
    "Priya Nair",
    "Rohan Verma",
    "Ananya Joshi",
    "Karan Malhotra",
    "Sneha Kapoor",
    "Aditya Kulkarni",
    "Pooja Bansal",
    "Siddharth Rao",
    "Kavita Agarwal",
    "Rahul Tiwari",
    "Meera Iyer",
    "Nikhil Saxena",
    "Divya Menon",
    "Amitabh Choudhary",
    "Shreya Pandey",
    "Varun Khanna",
    "Tanvi Deshmukh",
    "Manish Yadav",
    "Aarti Mishra",
    "Gaurav Jain",
    "Swati Kulkarni",
    "Deepak Chauhan",
    "Nisha Bhatia",
    "Harshvardhan Goel",
    "Ritika Sengupta",
    "Pranav Oberoi",
    "Komal Sharma",
    "Tushar Arora",
    "Bhavna Sethi",
    "Vivek Dubey",
    "Sonal Kulkarni",
    "Rajeshwari Menon",
    "Abhishek Sinha",
    "Preeti Chauhan",
    "Yashwant Patel",
    "Ishita Bose",
    "Mayank Aggarwal",
    "Pallavi Reddy",
    "Saurabh Joshi",
    "Nandini Kapoor",
    "Kunal Verma",
    "Simran Kaur",
    "Tarun Sharma",
    "Aditi Nair",
]


def clear_all_data(db: Session) -> None:
    for model in [
        AuditLog,
        Message,
        Conversation,
        CashCollection,
        Payment,
        Dispute,
        DeliveryEvidence,
        OrderChangeRequest,
        Invoice,
        Delivery,
        Subscription,
        Customer,
        SubscriptionPlan,
        Merchant,
    ]:
        db.query(model).delete(synchronize_session=False)
    db.flush()


def seed_demo_data(db: Session, reset: bool = False) -> dict:
    if reset:
        clear_all_data(db)
    else:
        existing = db.query(Merchant).filter(Merchant.id == "anita01").first()
        if existing:
            today = today_ist()
            friday = next_weekday(4, from_date=today, allow_same_day=True)
            active_subs = (
                db.query(Subscription)
                .filter(Subscription.merchant_id == existing.id, Subscription.status == SubscriptionStatus.ACTIVE.value)
                .count()
            )
            today_prep = sum(
                d.planned_quantity
                for d in db.query(Delivery)
                .filter(Delivery.merchant_id == existing.id, Delivery.delivery_date == today)
                .all()
            )
            friday_prep = sum(
                d.planned_quantity
                for d in db.query(Delivery)
                .filter(Delivery.merchant_id == existing.id, Delivery.delivery_date == friday)
                .all()
            )
            return {
                "merchant_id": existing.id,
                "join_code": existing.join_code,
                "active_subscribers": active_subs,
                "today_prep_count": today_prep,
                "friday_prep_count": friday_prep,
                "demo_customer_phone": "demo_customer_01",
            }

    today = today_ist()
    friday = next_weekday(4, from_date=today, allow_same_day=True)

    merchant = Merchant(
        id="anita01",
        join_code="ANITA01",
        business_name="Anita's Tiffins",
        owner_name="Anita Verma",
        category="tiffin",
        phone="+919811001100",
        service_area="Sector 18 & Sector 62, Noida",
        business_hours="08:00 - 20:00",
        payment_preferences={"upi": True, "cash": True, "paytm_preferred": True},
        is_active=True,
    )
    db.add(merchant)
    db.flush()

    lunch_plan = SubscriptionPlan(
        id="plan_anita_lunch",
        merchant_id=merchant.id,
        name="Monthly Lunch",
        meal_slot="lunch",
        price_paise=10000,  # ₹100
        delivery_days=[0, 1, 2, 3, 4],  # Monday to Friday
        delivery_time="13:00",
        modification_cutoff_time="09:00",
        billing_cycle="monthly",
        billing_type="postpaid",
        payment_modes=["UPI", "CASH"],
        is_active=True,
    )
    dinner_plan = SubscriptionPlan(
        id="plan_anita_dinner",
        merchant_id=merchant.id,
        name="Monthly Dinner",
        meal_slot="dinner",
        price_paise=11000,  # ₹110
        delivery_days=[0, 1, 2, 3, 4],
        delivery_time="20:00",
        modification_cutoff_time="16:00",
        billing_cycle="monthly",
        billing_type="postpaid",
        payment_modes=["UPI", "CASH"],
        is_active=True,
    )
    db.add_all([lunch_plan, dinner_plan])
    db.flush()

    month_start = today.replace(day=1)
    # Schedule window: from month_start through max(today + 14 days, friday + 7 days)
    window_end = max(today + timedelta(days=14), friday + timedelta(days=7))

    customers: list[Customer] = []
    subscriptions: list[Subscription] = []

    for idx, name in enumerate(SAMPLE_NAMES):
        is_riya = idx == 0
        phone = "demo_customer_01" if is_riya else f"+9198100{10000 + idx:05d}"
        sector = 18 if idx % 2 == 0 else 62
        cust = Customer(
            id=f"cust_{idx + 1:03d}",
            merchant_id=merchant.id,
            name=name,
            phone=phone,
            address=f"Flat {101 + idx}, Tower {'AB'[idx % 2]}, Sector {sector}, Noida",
            preferred_payment_mode="UPI" if idx % 4 != 2 else "CASH",
            advance_balance_paise=50000 if is_riya else (20000 if idx == 1 else 0),
            is_onboarded=True,
        )
        db.add(cust)
        customers.append(cust)

        sub = Subscription(
            id=f"sub_{idx + 1:03d}",
            merchant_id=merchant.id,
            customer_id=cust.id,
            plan_id=lunch_plan.id,
            default_quantity=1,
            start_date=month_start,
            status=SubscriptionStatus.ACTIVE.value,
        )
        db.add(sub)
        subscriptions.append(sub)

    db.flush()

    # Generate deliveries for all 48 subscribers
    all_deliveries: list[Delivery] = []
    cur = month_start
    while cur <= window_end:
        if cur.weekday() in (0, 1, 2, 3, 4):
            for idx, sub in enumerate(subscriptions):
                if cur < today:
                    status = DeliveryStatus.CUSTOMER_CONFIRMED.value
                    rider_qty = 1
                    cust_qty = 1
                    rider_name = "Ramesh Rider" if idx % 2 == 0 else "Suresh Rider"
                    rider_at = now_ist() - timedelta(days=(today - cur).days)
                    cust_at = rider_at
                else:
                    status = DeliveryStatus.SCHEDULED.value
                    rider_qty = None
                    cust_qty = None
                    rider_name = None
                    rider_at = None
                    cust_at = None

                d = Delivery(
                    merchant_id=merchant.id,
                    customer_id=sub.customer_id,
                    subscription_id=sub.id,
                    delivery_date=cur,
                    meal_slot="lunch",
                    planned_quantity=1,
                    unit_price_paise=10000,
                    rider_reported_quantity=rider_qty,
                    customer_confirmed_quantity=cust_qty,
                    billable_quantity=1,
                    status=status,
                    rider_name=rider_name,
                    rider_reported_at=rider_at,
                    customer_confirmed_at=cust_at,
                )
                all_deliveries.append(d)
        cur += timedelta(days=1)

    db.add_all(all_deliveries)
    db.flush()

    # Build monthly invoices for all 48 subscribers so dashboard totals are mathematically complete
    sample_invoices: list[Invoice] = []
    for cust in customers:
        inv = get_or_create_monthly_invoice(
            db,
            merchant_id=merchant.id,
            customer_id=cust.id,
            billing_period=today.strftime("%Y-%m"),
        )
        sample_invoices.append(inv)

    # Seed realistic multi-day Paytm + Cash payments across the last week (leaving Riya idx=0 clean for Golden Demo!)
    payment_schedule = [
        (1, 6, 40000, "PAYTM_UPI"),
        (3, 5, 30000, "GPAY_VIA_PAYTM"),
        (4, 4, 50000, "PAYTM_UPI"),
        (5, 3, 40000, "GPAY_VIA_PAYTM"),
        (6, 2, 30000, "PAYTM_UPI"),
        (7, 2, 20000, "GPAY_VIA_PAYTM"),
        (8, 1, 50000, "PAYTM_UPI"),
        (9, 1, 40000, "GPAY_VIA_PAYTM"),
        (10, 0, 30000, "PAYTM_UPI"),
    ]
    for idx, days_ago, target_amt, channel in payment_schedule:
        inv = sample_invoices[idx]
        if inv.outstanding_paise > 0:
            pay_amt = min(target_amt, inv.outstanding_paise)
            p = Payment(
                merchant_id=merchant.id,
                customer_id=customers[idx].id,
                invoice_id=inv.id,
                payment_reference=f"PYTM-SEED-{idx:03d}",
                provider="simulated_paytm",
                provider_transaction_id=f"TXN-SEED-PYTM-{idx:03d}",
                payment_channel=channel,
                mode=PaymentMode.PAYTM_ONLINE.value,
                amount_paise=pay_amt,
                status=PaymentStatus.SUCCESS.value,
                is_digital_paytm_volume=True,
                verified_at=now_ist() - timedelta(days=days_ago, hours=2),
            )
            db.add(p)
            db.flush()
            recalculate_invoice(db, inv)

    # Seed one pending cash handover from Neha Gupta (idx=2)
    neha_inv = sample_invoices[2]
    cash_pay = Payment(
        merchant_id=merchant.id,
        customer_id=customers[2].id,
        invoice_id=neha_inv.id,
        payment_reference="CASH-SEED-002",
        provider="cash",
        provider_transaction_id="CASH-TXN-SEED-002",
        payment_channel="CASH",
        mode=PaymentMode.CASH.value,
        amount_paise=30000,
        status=PaymentStatus.SUCCESS.value,
        is_digital_paytm_volume=False,
        verified_at=now_ist() - timedelta(hours=4),
    )
    db.add(cash_pay)
    db.flush()
    recalculate_invoice(db, neha_inv)

    cc = CashCollection(
        merchant_id=merchant.id,
        customer_id=customers[2].id,
        invoice_id=neha_inv.id,
        collector_name="Ramesh Rider",
        expected_amount_paise=30000,
        collected_amount_paise=30000,
        status=CashCollectionStatus.COLLECTED_BY_RIDER.value,
        payment_id=cash_pay.id,
        notes="Collected at Sector 18 reception; pending handover to Anita.",
        collected_at=now_ist() - timedelta(hours=4),
    )
    db.add(cc)

    # Seed one existing open sample dispute for Vikram Singh (idx=3) on the latest past weekday
    past_vikram_delivery = (
        db.query(Delivery)
        .filter(
            Delivery.customer_id == customers[3].id,
            Delivery.delivery_date < today,
        )
        .order_by(Delivery.delivery_date.desc())
        .first()
    )
    if past_vikram_delivery:
        past_vikram_delivery.status = DeliveryStatus.DISPUTED.value
        past_vikram_delivery.customer_confirmed_quantity = 0
        sample_dispute = Dispute(
            merchant_id=merchant.id,
            customer_id=customers[3].id,
            delivery_id=past_vikram_delivery.id,
            invoice_id=sample_invoices[3].id,
            ordered_quantity=1,
            rider_claimed_quantity=1,
            customer_claimed_quantity=0,
            disputed_amount_paise=10000,
            customer_complaint="Tiffin guard desk par nahi mila.",
            ai_summary="Vikram Singh reported missing 1 lunch on previous delivery; rider marked delivered.",
            ai_suggested_action=DisputeResolutionAction.REMOVE_DISPUTED_CHARGE.value,
            status=DisputeStatus.OPEN.value,
        )
        db.add(sample_dispute)
        db.flush()
        recalculate_invoice(db, sample_invoices[3])

    # Seed initial conversation for Riya Sharma so chat history exists
    riya = customers[0]
    conv = Conversation(
        merchant_id=merchant.id,
        customer_id=riya.id,
        customer_phone=riya.phone,
        channel="SIMULATOR",
        state_json={"customer_id": riya.id, "merchant_id": merchant.id},
    )
    db.add(conv)
    db.flush()
    db.add(
        Message(
            merchant_id=merchant.id,
            conversation_id=conv.id,
            direction="OUTBOUND",
            channel="SIMULATOR",
            message_type="text",
            content="Welcome to Anita's Tiffins! Your Monthly Lunch plan (₹100/meal, Mon-Fri) is active.",
        )
    )

    db.add(
        AuditLog(
            merchant_id=merchant.id,
            actor_type="SYSTEM",
            actor_id="seed_script",
            action="DEMO_DATA_SEEDED",
            entity_type="merchant",
            entity_id=merchant.id,
            summary="Seeded Anita's Tiffins with 48 active subscribers, Monthly Lunch (₹100), and Riya Sharma demo profile.",
            details_json={"active_subscribers": 48, "friday_date": friday.isoformat()},
        )
    )
    db.commit()

    friday_prep = sum(
        d.planned_quantity
        for d in db.query(Delivery)
        .filter(Delivery.merchant_id == merchant.id, Delivery.delivery_date == friday)
        .all()
    )
    today_prep = sum(
        d.planned_quantity
        for d in db.query(Delivery)
        .filter(Delivery.merchant_id == merchant.id, Delivery.delivery_date == today)
        .all()
    )

    return {
        "merchant_id": merchant.id,
        "join_code": merchant.join_code,
        "active_subscribers": 48,
        "today_prep_count": today_prep,
        "friday_prep_count": friday_prep,
        "demo_customer_phone": "demo_customer_01",
    }
