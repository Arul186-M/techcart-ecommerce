import json
import os
import boto3

sns = boto3.client("sns")

SNS_TOPIC_ARN = os.environ["SNS_TOPIC_ARN"]


def lambda_handler(event, context):
    records = event.get("Records", [])

    for record in records:
        body = record.get("body", "")

        try:
            order_event = json.loads(body)
        except json.JSONDecodeError:
            print("Ignoring non-JSON test message.")
            continue

        if order_event.get("event_type") != "ORDER_PLACED":
            print("Ignoring unsupported event type.")
            continue

        order = order_event.get("order", {})

        order_id = order.get("order_id")
        customer_email = order.get("customer_email")
        total_amount = order.get("total_amount")
        currency = order.get("currency", "INR")

        if not order_id or not customer_email or total_amount is None:
            raise ValueError("Order event is missing required information.")

        message = (
            "A new TechCart order has been placed successfully.\n\n"
            f"Order ID: {order_id}\n"
            f"Customer Email: {customer_email}\n"
            f"Total Amount: {currency} {total_amount}\n"
            "\nThank you for shopping with TechCart."
        )

        response = sns.publish(
            TopicArn=SNS_TOPIC_ARN,
            Subject=f"TechCart Order Confirmation - {order_id}",
            Message=message
        )

        print(
            f"Notification published for order {order_id}. "
            f"SNS Message ID: {response['MessageId']}"
        )

    return {
        "statusCode": 200,
        "processedRecords": len(records)
    }
