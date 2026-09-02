import React from 'react';

const ReturnPolicy: React.FC = () => {
    const sections = [
        {
            title: '1. Overview',
            content: `At Novara Labs, we are committed to delivering the highest quality research compounds to our clients. Due to the sensitive nature of our products and strict laboratory handling requirements, our return and refund policy is designed to protect both our customers and the integrity of our supply chain. Please read this policy carefully before placing your order.`,
        },
        {
            title: '2. Eligibility for Returns',
            content: `Returns and refunds may be issued under the following circumstances: the product received is damaged, defective, or compromised during shipping; the wrong product or incorrect quantity was delivered; the product fails to meet the purity specifications stated on the Certificate of Analysis (COA). Products that have been opened, used, stored improperly, or are returned for reasons unrelated to product quality or shipping errors are generally not eligible for a return or refund.`,
        },
        {
            title: '3. Return Request Timeframe',
            content: `All return or refund requests must be submitted within 14 days of receiving your order. To initiate a return, contact our support team at support@novaralabs.eu with your order number, a description of the issue, and photographic or analytical evidence (if applicable). Late requests may not be honored. We strongly recommend inspecting all packages upon delivery and reporting any visible damage immediately.`,
        },
        {
            title: '4. Damaged or Defective Products',
            content: `If your order arrives damaged or the product is defective, Novara Labs will, at our discretion, either replace the product at no additional cost or issue a full refund to the original payment method. You may be required to return the damaged product at our expense before a replacement is shipped. We reserve the right to request photographic evidence of damage before processing any claim.`,
        },
        {
            title: '5. Incorrect Orders',
            content: `If you receive an incorrect product or quantity, please contact us immediately. We will arrange for the correct product to be shipped to you as soon as possible and provide instructions for returning the incorrect item. Shipping costs for returning incorrect orders will be covered by Novara Labs. We apologize for any inconvenience and will prioritize resolving such issues.`,
        },
        {
            title: '6. Non-Returnable Items',
            content: `The following items are not eligible for return or refund: products that have been opened, unsealed, or partially used; products that have been stored outside the recommended conditions (temperature, humidity, light exposure) as specified on the product label or COA; custom-synthesized or made-to-order compounds; products purchased more than 14 days prior to the return request; and products where the issue is due to customer misuse or negligence.`,
        },
        {
            title: '7. Refund Process',
            content: `Once your return request is approved, refunds will be processed within 5–10 business days. Refunds will be credited to the original payment method used at the time of purchase. Please note that depending on your bank or payment provider, it may take an additional 3–5 business days for the refund to appear in your account. We will send you an email confirmation once the refund has been processed.`,
        },
        {
            title: '8. Shipping Costs',
            content: `For returns due to damaged, defective, or incorrect products, Novara Labs will cover all return shipping costs. For all other approved returns, the customer is responsible for return shipping costs. Original shipping charges are non-refundable unless the return is due to our error. We recommend using a trackable shipping method for all returns to ensure safe delivery.`,
        },
        {
            title: '9. Exchanges',
            content: `At this time, Novara Labs does not offer direct exchanges. If you wish to receive a different product, please initiate a return for the original item and place a new order for the desired product. Our support team can assist in expediting this process to minimize delays in your research.`,
        },
        {
            title: '10. Contact Us',
            content: `For any questions regarding our return policy or to initiate a return request, please reach out to our support team. We are dedicated to ensuring your satisfaction and will work with you to resolve any issues promptly and fairly. Contact us at support@novaralabs.eu or through our contact page.`,
        },
    ];

    return (
        <div className="bg-white min-h-screen">
            {/* Hero Section */}
            <section className="pt-28 sm:pt-32 lg:pt-48 px-4 sm:px-6 lg:px-12 pb-16 sm:pb-20 max-w-screen-2xl mx-auto">
                <div className="text-center lg:text-left">
                    <div className="text-[10px] font-black tracking-[0.4em] text-gray-300 uppercase mb-3 sm:mb-4 lg:mb-8">Legal</div>
                    <h1 className="text-3xl sm:text-4xl md:text-7xl lg:text-9xl font-black text-black uppercase tracking-tighter leading-[0.8] mb-6 sm:mb-8 lg:mb-12">
                        Return <br />
                        <span className="text-gray-200">Policy.</span>
                    </h1>
                    <p className="text-lg md:text-xl text-gray-400 font-medium leading-relaxed max-w-2xl">
                        We stand behind the quality of every compound we ship. Learn about our return and refund process for research products.
                    </p>
                    <div className="mt-6 text-xs font-bold tracking-widest text-gray-300 uppercase">
                        Last Updated — September 2026
                    </div>
                </div>
            </section>

            {/* Content Section */}
            <section className="bg-zinc-950 py-16 sm:py-24 lg:py-32 px-4 sm:px-6 lg:px-12 relative overflow-hidden">
                <div className="max-w-screen-xl mx-auto relative z-10">
                    <div className="space-y-12 lg:space-y-16">
                        {sections.map((section, index) => (
                            <div
                                key={index}
                                className="border-l-2 border-orange-500/20 pl-6 lg:pl-12 hover:border-orange-500/60 transition-colors duration-500"
                            >
                                <h2 className="text-lg lg:text-2xl font-black text-white uppercase tracking-tight mb-4 lg:mb-6">
                                    {section.title}
                                </h2>
                                <p className="text-white/40 text-sm lg:text-base font-medium leading-relaxed lg:leading-loose max-w-4xl">
                                    {section.content}
                                </p>
                            </div>
                        ))}
                    </div>
                </div>
                <div className="absolute top-0 right-0 w-[400px] lg:w-[800px] h-[400px] lg:h-[800px] bg-white/[0.02] blur-[100px] lg:blur-[150px] rounded-full pointer-events-none translate-x-1/2 -translate-y-1/2"></div>
                <div className="absolute bottom-0 left-0 w-[300px] lg:w-[600px] h-[300px] lg:h-[600px] bg-orange-500/[0.02] blur-[100px] lg:blur-[120px] rounded-full pointer-events-none -translate-x-1/2 translate-y-1/2"></div>
            </section>

            {/* Contact CTA */}
            <section className="py-16 sm:py-24 lg:py-32 px-4 sm:px-6 lg:px-12">
                <div className="max-w-screen-2xl mx-auto bg-gray-50 rounded-2xl p-6 sm:p-10 lg:p-24 text-center relative overflow-hidden group border border-gray-100">
                    <h2 className="text-2xl sm:text-3xl md:text-6xl font-black text-black uppercase tracking-tighter mb-6 sm:mb-8 leading-none relative z-10">
                        Need to Start <br />
                        <span className="text-gray-300">A Return?</span>
                    </h2>
                    <p className="text-gray-500 mb-10 lg:mb-14 text-lg lg:text-xl max-w-xl mx-auto font-medium relative z-10">
                        Our support team will guide you through the process and ensure a smooth resolution.
                    </p>
                    <a
                        href="/contact"
                        className="relative z-10 px-10 lg:px-16 py-4 lg:py-6 bg-orange-500 text-white rounded-xl font-black uppercase tracking-widest text-sm lg:text-lg hover:bg-orange-600 transition-colors shadow-2xl shadow-orange-500/10 inline-block"
                    >
                        Contact Support
                    </a>
                </div>
            </section>
        </div>
    );
};

export default ReturnPolicy;
