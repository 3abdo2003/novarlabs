import React from 'react';

const Terms: React.FC = () => {
    const sections = [
        {
            title: '1. Acceptance of Terms',
            content: `By accessing, browsing, or placing orders through the Novara Labs website ("Site"), you acknowledge that you have read, understood, and agree to be bound by these Terms of Service ("Terms"). If you do not agree with any part of these Terms, you must discontinue use of the Site immediately. Novara Labs reserves the right to update, modify, or replace these Terms at any time without prior notice. Continued use of the Site after changes constitutes acceptance of revised Terms.`,
        },
        {
            title: '2. Research Use Only',
            content: `All products sold by Novara Labs are intended strictly for in-vitro laboratory research and educational purposes only. Products are NOT intended for human or veterinary use, food additives, drug purposes, diagnostics, or any form of human consumption. By purchasing products from Novara Labs, you confirm that you are a qualified researcher, academic institution, or authorized entity engaging in lawful scientific research. Misuse of our products in ways inconsistent with their intended research purpose is strictly prohibited and may result in account suspension and legal action.`,
        },
        {
            title: '3. Eligibility & Account Responsibility',
            content: `You must be at least 18 years of age to place an order on our Site. By creating an account or placing an order, you represent and warrant that all registration information you submit is truthful and accurate. You are solely responsible for maintaining the confidentiality of your account credentials and for all activities that occur under your account. Novara Labs is not liable for any unauthorized access to your account. You agree to notify us immediately of any unauthorized use.`,
        },
        {
            title: '4. Orders & Pricing',
            content: `All prices displayed on the Site are listed in the applicable currency and are subject to change without notice. Novara Labs reserves the right to refuse, cancel, or limit any order for any reason, including but not limited to: product availability errors, pricing errors, suspected fraudulent activity, or orders that appear to violate our research-use policy. An order confirmation email does not constitute acceptance of your order. Acceptance occurs only when the product has been shipped.`,
        },
        {
            title: '5. Payment',
            content: `Payment must be received in full before any order is processed or shipped. We accept major credit cards, bank transfers, and cryptocurrency payments as indicated at checkout. All transactions are processed through secure, PCI-compliant payment gateways. You agree that you will not use stolen or unauthorized payment methods. Any fraudulent transactions will be reported to the appropriate authorities.`,
        },
        {
            title: '6. Shipping & Delivery',
            content: `Novara Labs ships internationally from our European-based facilities. Delivery times are estimates and are not guaranteed. We are not responsible for delays caused by customs, carrier issues, incorrect shipping addresses, or events beyond our control. Risk of loss and title for items purchased pass to you upon delivery to the carrier. It is your responsibility to ensure that the shipping address provided is accurate and complete.`,
        },
        {
            title: '7. Intellectual Property',
            content: `All content on this Site, including but not limited to text, graphics, logos, images, product descriptions, data compilations, and software, is the property of Novara Labs or its content suppliers and is protected by international copyright, trademark, and intellectual property laws. You may not reproduce, distribute, modify, create derivative works from, publicly display, or exploit any content from this Site without prior written consent from Novara Labs.`,
        },
        {
            title: '8. Limitation of Liability',
            content: `To the maximum extent permitted by applicable law, Novara Labs, its officers, directors, employees, and agents shall not be liable for any indirect, incidental, special, consequential, or punitive damages arising out of or related to your use of the Site or purchase of products. Our total liability for any claim arising from a transaction shall not exceed the purchase price of the product(s) in question. This limitation applies regardless of the theory of liability.`,
        },
        {
            title: '9. Indemnification',
            content: `You agree to indemnify, defend, and hold harmless Novara Labs and its affiliates, officers, directors, employees, and agents from and against any claims, liabilities, damages, losses, and expenses (including reasonable attorneys' fees) arising from your use of the Site, violation of these Terms, or misuse of products purchased from us.`,
        },
        {
            title: '10. Governing Law',
            content: `These Terms shall be governed by and construed in accordance with the laws of Poland, without regard to its conflict of law provisions. Any disputes arising under these Terms shall be subject to the exclusive jurisdiction of the courts located in Warsaw, Poland. If any provision of these Terms is found to be invalid or unenforceable, the remaining provisions shall continue in full force and effect.`,
        },
    ];

    return (
        <div className="bg-white min-h-screen">
            {/* Hero Section */}
            <section className="pt-28 sm:pt-32 lg:pt-48 px-4 sm:px-6 lg:px-12 pb-16 sm:pb-20 max-w-screen-2xl mx-auto">
                <div className="text-center lg:text-left">
                    <div className="text-[10px] font-black tracking-[0.4em] text-gray-300 uppercase mb-3 sm:mb-4 lg:mb-8">Legal</div>
                    <h1 className="text-3xl sm:text-4xl md:text-7xl lg:text-9xl font-black text-black uppercase tracking-tighter leading-[0.8] mb-6 sm:mb-8 lg:mb-12">
                        Terms of <br />
                        <span className="text-gray-200">Service.</span>
                    </h1>
                    <p className="text-lg md:text-xl text-gray-400 font-medium leading-relaxed max-w-2xl">
                        Please review our terms carefully before using the Novara Labs platform or purchasing any research compounds.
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
                        Questions About <br />
                        <span className="text-gray-300">Our Terms?</span>
                    </h2>
                    <p className="text-gray-500 mb-10 lg:mb-14 text-lg lg:text-xl max-w-xl mx-auto font-medium relative z-10">
                        Our legal and support teams are here to help clarify any questions regarding our policies.
                    </p>
                    <a
                        href="/contact"
                        className="relative z-10 px-10 lg:px-16 py-4 lg:py-6 bg-orange-500 text-white rounded-xl font-black uppercase tracking-widest text-sm lg:text-lg hover:bg-orange-600 transition-colors shadow-2xl shadow-orange-500/10 inline-block"
                    >
                        Contact Us
                    </a>
                </div>
            </section>
        </div>
    );
};

export default Terms;
